#!/usr/bin/env bash
set -euo pipefail

start_background() {
  local name="$1"
  shift
  local pid_file="/tmp/openlink-desktop-${name}.pid"
  if [[ -f "$pid_file" ]] && kill -0 "$(cat "$pid_file")" 2>/dev/null; then
    return
  fi
  "$@" >>"/tmp/openlink-desktop-${name}.log" 2>&1 &
  echo "$!" >"$pid_file"
}

wait_for_file() {
  local path="$1"
  for _ in $(seq 1 150); do
    [[ -e "$path" ]] && return 0
    sleep 0.2
  done
  echo "Timed out waiting for $path" >&2
  return 1
}

wait_for_process() {
  local process_name="$1"
  local pid_file="$2"
  for _ in $(seq 1 100); do
    pgrep -u openlink -x "$process_name" >/dev/null 2>&1 && return 0
    if [[ -f "$pid_file" ]] && ! kill -0 "$(cat "$pid_file")" 2>/dev/null; then
      break
    fi
    sleep 0.2
  done
  return 1
}

configure_xfce_wallpaper() {
  local wallpaper=/usr/share/xfce4/backdrops/xubuntu-wallpaper.png
  if [[ ! -r "$wallpaper" ]]; then
    echo "Ubuntu desktop wallpaper is missing: $wallpaper" >&2
    return 1
  fi

  if [[ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]]; then
    echo "Xfce wallpaper configuration must run inside its D-Bus session" >&2
    return 1
  fi

  local property
  for property in \
    /xfce4-desktop/backdrop/screen0/monitor0/image \
    /xfce4-desktop/backdrop/screen0/monitor0/workspace-0/image; do
    xfconf-query -c xfce4-desktop -p "$property" -n -t string -s "$wallpaper"
  done
}

run_xfce_session() {
  startxfce4 &
  local xfce_launcher_pid=$!
  local started=false
  for _ in $(seq 1 100); do
    if pgrep -u openlink -x xfce4-session >/dev/null 2>&1; then
      started=true
      break
    fi
    if ! kill -0 "$xfce_launcher_pid" 2>/dev/null; then
      wait "$xfce_launcher_pid" || true
      break
    fi
    sleep 0.2
  done

  if [[ "$started" != true ]]; then
    echo "Xfce did not start" >&2
    return 1
  fi

  configure_xfce_wallpaper
  wait "$xfce_launcher_pid"
}

if [[ "${1:-}" == "--run-xfce-session" ]]; then
  run_xfce_session
  exit $?
fi

if [[ "${OPENLINK_DESKTOP_MODE:-ubuntu-container}" == "ubuntu-iso" ]]; then
  # The installer VM is a valid, observable desktop surface. Start websockify
  # up front so the chat tab can attach to the first-boot installer instead of
  # waiting (and timing out) through the whole install/golden-disk build.
  # noVNC reconnects when the installer exits and the installed VM takes over
  # the same 5900 port.
  start_background ubuntu-vm bash /opt/openlink/desktop/run-ubuntu-vm.sh
  desktop_pid_file=/tmp/openlink-desktop-ubuntu-vm.pid
  start_background websockify /usr/bin/websockify --web=/usr/share/novnc 6080 localhost:5900
  wait_for_file /tmp/openlink-ubuntu-vm-vnc.ready
else
  mkdir -p /run/user/1000 /tmp/openlink-runtime-openlink
  chown openlink:openlink /run/user/1000 /tmp/openlink-runtime-openlink
  chmod 700 /run/user/1000 /tmp/openlink-runtime-openlink

  # GNOME sessions are systemd user units. The Project VM has systemd and
  # must use its user manager/bus so org.freedesktop.systemd1 is available.
  # Container desktops (E1) keep the private dbus-run-session fallback.
  desktop_bus=/run/user/1000/bus
  if [[ -d /run/systemd/system ]]; then
    systemctl start user@1000.service 2>/dev/null || true
    for _ in $(seq 1 50); do
      [[ -S "$desktop_bus" ]] && break
      runuser -u openlink -- env XDG_RUNTIME_DIR=/run/user/1000 systemctl --user start dbus.socket >/dev/null 2>&1 || true
      sleep 0.2
    done
  fi
  if [[ "${OPENLINK_DESKTOP_REQUIRE_GNOME:-0}" == "1" && ! -S "$desktop_bus" ]]; then
    echo "GNOME requires the systemd user D-Bus bus" >&2
    exit 1
  fi

  # agent-desktop reads the AT-SPI tree. Ubuntu does not enable the toolkit
  # bridge by default. Enable it before GNOME starts; the accessibility bus is
  # resolved after the session is up because a restart can allocate a new bus
  # GUID.
  desktop_atspi_address=unix:path=/run/user/1000/at-spi/bus_0
  if [[ -S "$desktop_bus" ]]; then
    runuser -u openlink -- env \
      HOME=/home/openlink \
      XDG_RUNTIME_DIR=/run/user/1000 \
      DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
      gsettings set org.gnome.desktop.interface toolkit-accessibility true >/dev/null 2>&1 || true
  fi

  start_background xvfb Xvfb :0 -screen 0 1280x800x24 -nolisten tcp -ac +extension RANDR
  wait_for_file /tmp/.X11-unix/X0

  desktop_env=(
    HOME=/home/openlink
    DISPLAY=:0
    XDG_RUNTIME_DIR=/run/user/1000
    AT_SPI_BUS_ADDRESS="$desktop_atspi_address"
    GTK_MODULES=gail:atk-bridge
    XDG_SESSION_TYPE=x11
    XDG_CURRENT_DESKTOP=ubuntu:GNOME
    GNOME_SHELL_SESSION_MODE=ubuntu
    LIBGL_ALWAYS_SOFTWARE=1
  )
  if [[ -S "$desktop_bus" ]]; then
    start_background gnome runuser -u openlink -- env "${desktop_env[@]}" DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" gnome-session --session=ubuntu
  else
    start_background gnome runuser -u openlink -- env "${desktop_env[@]}" dbus-run-session -- gnome-session --session=ubuntu
  fi
  desktop_process_name=gnome-shell
  desktop_pid_file=/tmp/openlink-desktop-gnome.pid
  if ! wait_for_process "$desktop_process_name" "$desktop_pid_file"; then
    if [[ "${OPENLINK_DESKTOP_REQUIRE_GNOME:-0}" == "1" ]]; then
      echo "GNOME did not start; T1 requires the Ubuntu GNOME desktop" >&2
      tail -n 80 /tmp/openlink-desktop-gnome.log >&2 || true
      exit 1
    fi
    echo "GNOME did not start; using the Xfce desktop fallback in this sandbox" >&2
    pkill -u openlink -x gnome-session 2>/dev/null || true
    pkill -u openlink -x gnome-shell 2>/dev/null || true
    start_background xfce runuser -u openlink -- env \
      HOME=/home/openlink \
      DISPLAY=:0 \
      XDG_RUNTIME_DIR=/run/user/1000 \
      XDG_SESSION_TYPE=x11 \
      XDG_CURRENT_DESKTOP=XFCE \
      DESKTOP_SESSION=xfce \
      LIBGL_ALWAYS_SOFTWARE=1 \
      dbus-run-session -- bash /opt/openlink/desktop/start.sh --run-xfce-session
    desktop_process_name=xfce4-session
    desktop_pid_file=/tmp/openlink-desktop-xfce.pid
    if ! wait_for_process "$desktop_process_name" "$desktop_pid_file"; then
      echo "Xfce did not start; desktop session logs follow" >&2
      tail -n 80 /tmp/openlink-desktop-gnome.log /tmp/openlink-desktop-xfce.log >&2 || true
      exit 1
    fi
  fi

  sleep 1
  if ! pgrep -u openlink -x "$desktop_process_name" >/dev/null 2>&1; then
    echo "Desktop session exited during startup" >&2
    exit 1
  fi
  if [[ "${OPENLINK_DESKTOP_REQUIRE_GNOME:-0}" == "1" ]] && pgrep -u openlink -x gnome-shell >/dev/null 2>&1; then
    if [[ -S "$desktop_bus" ]] && command -v dbus-send >/dev/null 2>&1; then
      resolved_atspi_address="$(runuser -u openlink -- env \
        HOME=/home/openlink \
        XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        dbus-send --session --print-reply --dest=org.a11y.Bus /org/a11y/bus org.a11y.Bus.GetAddress 2>/dev/null \
        | sed -n 's/.*string "\(.*\)".*/\1/p' || true)"
      if [[ -n "$resolved_atspi_address" ]]; then
        desktop_atspi_address="$resolved_atspi_address"
      fi
    fi
    if [[ -x /usr/libexec/at-spi2-registryd ]]; then
      pkill -u openlink -x at-spi2-registryd 2>/dev/null || true
      start_background at-spi-registry runuser -u openlink -- env \
        HOME=/home/openlink \
        XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        AT_SPI_BUS_ADDRESS="$desktop_atspi_address" \
        /usr/libexec/at-spi2-registryd
    fi
    desktop_tool_socket=/run/user/1000/openlink-desktop-tool.sock
    rm -f "$desktop_tool_socket"
    start_background desktop-tool runuser -u openlink -- env \
      HOME=/home/openlink \
      DISPLAY=:0 \
      XDG_RUNTIME_DIR=/run/user/1000 \
      DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
      AT_SPI_BUS_ADDRESS="$desktop_atspi_address" \
      GTK_MODULES=gail:atk-bridge \
      XDG_SESSION_TYPE=x11 \
      XDG_CURRENT_DESKTOP=ubuntu:GNOME \
      OPENLINK_DESKTOP_TOOL_SOCKET="$desktop_tool_socket" \
      /usr/local/bin/node /opt/openlink/desktop/desktop-tool-bridge.mjs
    if ! wait_for_file "$desktop_tool_socket"; then
      echo "T1 agent-desktop bridge did not start" >&2
      tail -n 80 /tmp/openlink-desktop-desktop-tool.log >&2 || true
      exit 1
    fi
    if [[ -f /opt/openlink/desktop/vault-chrome.mjs ]]; then
      start_background vault-chrome env HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS="unix:path=$desktop_bus" AT_SPI_BUS_ADDRESS="$desktop_atspi_address" \
        /usr/local/bin/node /opt/openlink/desktop/vault-chrome.mjs serve
    fi
  fi

  # Product desktop defaults: Chrome as the browser and the Astreusn
  # light/dark wallpaper pair. These apply to the GNOME session only; the E1
  # container fallback keeps its own desktop.
  if [[ -S "$desktop_bus" ]] && pgrep -u openlink -x gnome-shell >/dev/null 2>&1; then
    if command -v google-chrome-stable >/dev/null 2>&1; then
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        gsettings set org.gnome.shell favorite-apps \
        "['google-chrome.desktop','org.gnome.Nautilus.desktop','org.gnome.Terminal.desktop','org.gnome.Settings.desktop','snap-store_snap-store.desktop','org.gnome.Yelp.desktop','libreoffice-writer.desktop']" >/dev/null 2>&1 || true
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        xdg-settings set default-web-browser google-chrome.desktop >/dev/null 2>&1 || true
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        xdg-mime default google-chrome.desktop x-scheme-handler/http x-scheme-handler/https >/dev/null 2>&1 || true
    fi
    background_light=/usr/share/backgrounds/astreusn/astreusn-ubuntu-light-3840x2160.png
    background_dark=/usr/share/backgrounds/astreusn/astreusn-ubuntu-dark-3840x2160.png
    if [[ -f "$background_light" && -f "$background_dark" ]]; then
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        gsettings set org.gnome.desktop.background picture-uri "file://$background_light" >/dev/null 2>&1 || true
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        gsettings set org.gnome.desktop.background picture-uri-dark "file://$background_dark" >/dev/null 2>&1 || true
      runuser -u openlink -- env \
        HOME=/home/openlink DISPLAY=:0 XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        gsettings set org.gnome.desktop.background picture-options "'zoom'" >/dev/null 2>&1 || true
    fi
  fi

  # There is no GDM/logind graphical seat behind Xvfb. Disable lock/blanking
  # so the shared remote desktop never presents an unusable lock screen.
  if [[ -S "$desktop_bus" ]]; then
    for setting in \
      "org.gnome.desktop.screensaver lock-enabled false" \
      "org.gnome.desktop.screensaver idle-activation-enabled false" \
      "org.gnome.desktop.lockdown disable-lock-screen true" \
      "org.gnome.desktop.session idle-delay 0"; do
      runuser -u openlink -- env \
        HOME=/home/openlink \
        DISPLAY=:0 \
        XDG_RUNTIME_DIR=/run/user/1000 \
        DBUS_SESSION_BUS_ADDRESS=unix:path="$desktop_bus" \
        gsettings set $setting >/dev/null 2>&1 || true
    done
  fi
  start_background x11vnc x11vnc -display :0 -forever -shared -rfbport 5900 -localhost -nopw -xrandr
  start_background websockify /usr/bin/websockify --web=/usr/share/novnc 6080 localhost:5900
fi

for _ in $(seq 1 30); do
  if curl --silent --fail http://127.0.0.1:6080/vnc.html >/dev/null; then break; fi
  sleep 0.2
done

websockify_pid="$(cat /tmp/openlink-desktop-websockify.pid)"
desktop_pid="$(cat "$desktop_pid_file")"
while kill -0 "$desktop_pid" 2>/dev/null && kill -0 "$websockify_pid" 2>/dev/null; do
  sleep 1
done
if ! kill -0 "$desktop_pid" 2>/dev/null; then
  echo "Desktop process exited; desktop endpoint is no longer ready" >&2
  exit 1
fi
tail --pid="$websockify_pid" -f /dev/null
