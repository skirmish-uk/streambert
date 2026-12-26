package io.github.skirmish_uk.streambert;

import android.app.UiModeManager;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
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
        if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
        int repeat = event.getRepeatCount();
        boolean direction = key.equals("up") || key.equals("down") || key.equals("left") || key.equals("right");

        if (pointer != null) keepPointer();
        if (pointer != null && direction) {
            pointer.move(key, repeat);
            mouse(MotionEvent.ACTION_HOVER_MOVE, 0); // players show their controls on mouse movement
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
            new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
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

    private class Pointer extends View {

        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float x;
        float y;

        Pointer(Context context) {
            super(context);
            View root = activity.getWindow().getDecorView();
            x = root.getWidth() / 2f;
            y = root.getHeight() / 2f;
        }

        void move(String key, int repeat) {
            float step = density * Math.min(10 + repeat * 2, 36);
            if (key.equals("left")) x -= step;
            if (key.equals("right")) x += step;
            if (key.equals("up")) y -= step;
            if (key.equals("down")) y += step;
            x = Math.max(0, Math.min(getWidth() - 1, x));
            y = Math.max(0, Math.min(getHeight() - 1, y));
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            paint.setColor(Color.WHITE);
            canvas.drawCircle(x, y, 9 * density, paint);
            paint.setColor(Color.parseColor("#e50914"));
            canvas.drawCircle(x, y, 6 * density, paint);
        }
    }
}
