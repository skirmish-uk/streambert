package io.github.skirmish_uk.streambert;

import android.app.UiModeManager;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.SystemClock;
import android.view.Choreographer;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import android.widget.Toast;

/**
 * TV remote support. Keys go to the web app (src/utils/useTvRemote.js), or move
 * an on-screen pointer for embedded players that need a real click.
 */
class RemoteControl {

    private final MainActivity activity;
    private final WebView web;
    private final float density;
    private Pointer pointer;
    private boolean hintShown;
    private boolean keyboardReset;
    private final Runnable hideWhenIdle = this::hidePointer;

    RemoteControl(MainActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        this.density = activity.getResources().getDisplayMetrics().density;
    }

    static boolean isTv(Context context) {
        UiModeManager modes = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
        return (
            modes.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION ||
            context.getPackageManager().hasSystemFeature("amazon.hardware.fire_tv")
        );
    }

    private static String name(int keyCode) {
        return switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP -> "up";
            case KeyEvent.KEYCODE_DPAD_DOWN -> "down";
            case KeyEvent.KEYCODE_DPAD_LEFT -> "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT -> "right";
            case KeyEvent.KEYCODE_DPAD_CENTER -> "center";
            case KeyEvent.KEYCODE_MENU -> "menu";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "playpause";
            case KeyEvent.KEYCODE_MEDIA_REWIND -> "rewind";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "forward";
            default -> null;
        };
    }

    /** Returns true if the key was used. */
    boolean onKey(KeyEvent event) {
        String key = name(event.getKeyCode());
        if (key == null) return false;
        if (event.getAction() != KeyEvent.ACTION_DOWN) {
            if (pointer != null) pointer.release(key);
            return true;
        }
        int repeat = event.getRepeatCount();
        boolean direction = key.equals("up") || key.equals("down") || key.equals("left") || key.equals("right");

        if (pointer != null) keepPointer();
        if (pointer != null && direction) {
            pointer.press(key);
        } else if (pointer != null && (key.equals("rewind") || key.equals("forward"))) {
            mouse(MotionEvent.ACTION_SCROLL, key.equals("rewind") ? 1 : -1); // long menus
        } else if (repeat > 0 && (!direction || repeat % 3 != 0)) {
            return true;
        } else if (pointer != null && key.equals("center")) {
            tap(pointer.x, pointer.y);
        } else {
            web.evaluateJavascript("window.__streambertRemote && window.__streambertRemote('" + key + "')", null);
        }
        return true;
    }

    boolean hidePointer() {
        web.removeCallbacks(hideWhenIdle);
        if (pointer == null) return false;
        ((ViewGroup) pointer.getParent()).removeView(pointer);
        pointer = null;
        return true;
    }

    void togglePointer() {
        if (hidePointer()) return;
        pointer = new Pointer(activity);
        ((ViewGroup) activity.getWindow().getDecorView()).addView(
            pointer,
            new ViewGroup.LayoutParams(pointer.size(), pointer.size())
        );
        mouse(MotionEvent.ACTION_HOVER_MOVE, 0);
        keepPointer();
    }

    private void keepPointer() {
        web.removeCallbacks(hideWhenIdle);
        web.postDelayed(hideWhenIdle, 15000);
    }

    /** Once per launch, when the player first opens. */
    void showHint() {
        if (hintShown) return;
        hintShown = true;
        Toast.makeText(
            activity,
            "OK: play/pause   \u25C0 \u25B6: skip   \u25B2 \u25BC: pointer for audio, subtitles and settings",
            Toast.LENGTH_LONG
        ).show();
    }

    void tapCenter() {
        View root = activity.getWindow().getDecorView();
        tap(root.getWidth() / 2f, root.getHeight() / 2f);
    }

    /**
     * Once per launch. The system remembers a request to show the keyboard, even
     * after a restart, and would open it again without a field to type into.
     */
    void resetKeyboard() {
        if (keyboardReset) return;
        keyboardReset = true;
        InputMethodManager keyboard = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
        web.postDelayed(() -> keyboard.hideSoftInputFromWindow(web.getWindowToken(), 0), 300);
    }

    /** Taps a text field, given as a fraction of the page, which opens the keyboard. */
    void tapField(float x, float y) {
        int[] at = new int[2];
        web.getLocationInWindow(at);
        web.requestFocus();
        tap(at[0] + x * web.getWidth(), at[1] + y * web.getHeight());
    }

    private void tap(float x, float y) {
        long down = SystemClock.uptimeMillis();
        send(down, down, MotionEvent.ACTION_DOWN, x, y);
        web.postDelayed(() -> send(down, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y), 60);
    }

    private void send(long down, long now, int action, float x, float y) {
        MotionEvent event = MotionEvent.obtain(down, now, action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        activity.dispatchTouchEvent(event);
        event.recycle();
    }

    private void mouse(int action, float scroll) {
        MotionEvent.PointerProperties id = new MotionEvent.PointerProperties();
        id.toolType = MotionEvent.TOOL_TYPE_MOUSE;
        MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
        at.x = pointer.x;
        at.y = pointer.y;
        at.setAxisValue(MotionEvent.AXIS_VSCROLL, scroll);
        long now = SystemClock.uptimeMillis();
        MotionEvent event = MotionEvent.obtain(
            now, now, action, 1,
            new MotionEvent.PointerProperties[] { id }, new MotionEvent.PointerCoords[] { at },
            0, 0, 1, 1, 0, 0, InputDevice.SOURCE_MOUSE, 0
        );
        activity.dispatchGenericMotionEvent(event);
        event.recycle();
    }

    /**
     * A small dot that glides while a direction is held. Only the dot moves (no
     * full-screen repaint), once per display frame.
     */
    private class Pointer extends View implements Choreographer.FrameCallback {

        private static final float START_SPEED = 220; // dp per second
        private static final float TOP_SPEED = 900;
        private static final float RAMP_SECONDS = 0.8f;
        private static final int RADIUS = 9; // dp

        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private String held; // direction being held, or null
        private long heldSince;
        private long lastKey;
        private long lastFrame;
        private long lastHover;
        private float vx;
        private float vy;
        private boolean running;
        float x;
        float y;

        Pointer(Context context) {
            super(context);
            View root = activity.getWindow().getDecorView();
            x = root.getWidth() / 2f;
            y = root.getHeight() / 2f;
            place();
        }

        int size() {
            return Math.round(2 * RADIUS * density);
        }

        private void place() {
            setTranslationX(x - size() / 2f);
            setTranslationY(y - size() / 2f);
        }

        void press(String key) {
            long now = SystemClock.uptimeMillis();
            lastKey = now;
            if (key.equals(held)) return;
            if (held == null) heldSince = now;
            held = key;
            // Start at once, so that a short press still moves the dot a little
            vx = START_SPEED * dirX();
            vy = START_SPEED * dirY();
            if (running) return;
            running = true;
            lastFrame = 0;
            Choreographer.getInstance().postFrameCallback(this);
        }

        void release(String key) {
            if (key.equals(held)) held = null;
        }

        private int dirX() {
            return "left".equals(held) ? -1 : "right".equals(held) ? 1 : 0;
        }

        private int dirY() {
            return "up".equals(held) ? -1 : "down".equals(held) ? 1 : 0;
        }

        @Override
        public void doFrame(long nanos) {
            if (pointer != this) return;
            long now = SystemClock.uptimeMillis();
            float dt = lastFrame == 0 ? 1 / 60f : Math.min((nanos - lastFrame) / 1e9f, 0.05f);
            lastFrame = nanos;
            if (now - lastKey > 800) held = null; // the key-up never arrived

            float ramp = Math.min((now - heldSince) / 1000f / RAMP_SECONDS, 1);
            float speed = START_SPEED + (TOP_SPEED - START_SPEED) * ramp * ramp;
            float ease = Math.min(1, dt * 18);
            vx += (speed * dirX() - vx) * ease;
            vy += (speed * dirY() - vy) * ease;
            View root = activity.getWindow().getDecorView();
            x = Math.max(0, Math.min(root.getWidth() - 1, x + vx * density * dt));
            y = Math.max(0, Math.min(root.getHeight() - 1, y + vy * density * dt));
            place();

            running = held != null || Math.abs(vx) + Math.abs(vy) > 8;
            // The page needs to follow the dot, but not on every frame
            if (!running || now - lastHover > 100) {
                lastHover = now;
                mouse(MotionEvent.ACTION_HOVER_MOVE, 0);
            }
            if (running) Choreographer.getInstance().postFrameCallback(this);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float c = getWidth() / 2f;
            paint.setColor(Color.WHITE);
            canvas.drawCircle(c, c, c, paint);
            paint.setColor(Color.parseColor("#e50914"));
            canvas.drawCircle(c, c, c * 2 / 3, paint);
        }
    }
}
