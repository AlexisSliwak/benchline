#!/usr/bin/env bash
set -euo pipefail

# Use real package managers in disposable containers. Only the release folder
# is mounted, read-only. Run the installed files as the ordinary desktop user.
folder=$(realpath "${BENCHLINE_RELEASE_DIR:-release}")
stable=$(node -p "require('./package.json').version")
scratch=$(mktemp -d /tmp/benchline-install.XXXXXXXX)
cleanup_installer_test() {
  [[ "$(realpath "$scratch")" == /tmp/benchline-install.???????? ]] && rm -rf -- "$scratch"
}
trap cleanup_installer_test EXIT
export BENCHLINE_RELEASE_DIR="$folder"

for format in deb rpm; do
  image=debian:bookworm-slim
  if [[ "$format" == rpm ]]; then image=fedora:44; fi
  mkdir -p "$scratch/$format"
  docker run --rm -i --mount "type=bind,src=$folder,dst=/packages,readonly" \
    "$image" /bin/bash -s -- "$format" "$stable" <<'CONTAINER' | tar -xf - -C "$scratch/$format"
set -euo pipefail
exec 3>&1 1>&2
format=$1
stable="/packages/Benchline-$2-linux-x64.$format"
nightly=(/packages/Benchline-*-nightly.*-linux-x64."$format")
[[ -f "$stable" && ${#nightly[@]} == 1 && -f "${nightly[0]}" ]]
if [[ "$format" == deb ]]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
fi
mkdir -p /tmp/installed /home/test/.config/Benchline
echo preserved >/home/test/.config/Benchline/sentinel
for channel in stable nightly; do
  file="$stable"
  if [[ "$channel" == nightly ]]; then file="${nightly[0]}"; fi
  version=${file#/packages/Benchline-}
  version=${version%-linux-x64.*}
  if [[ "$format" == deb ]]; then
    apt-get install -y --no-install-recommends "$file"
    actual=$(dpkg-query -W -f='${Version}' benchline)
    dpkg --verify benchline
  else
    dnf install --setopt=install_weak_deps=False -y "$file"
    actual=$(rpm -q --qf '%{VERSION}' benchline)
    rpm --verify benchline
  fi
  [[ "$actual" == "${version/-nightly./~nightly.}" ]]
  [[ "$(readlink -f /usr/bin/benchline)" == /opt/benchline/benchline ]]
  [[ "$(stat -c '%u:%g:%a' /opt/benchline/chrome-sandbox)" == 0:0:4755 ]]
  test -x /opt/benchline/resources/probe
  test -f /usr/share/icons/hicolor/256x256/apps/benchline.png
  grep -Fx 'Exec=/opt/benchline/benchline' /usr/share/applications/benchline.desktop
  ldd /opt/benchline/benchline >/tmp/libs
  if grep 'not found' /tmp/libs; then exit 1; fi
  ELECTRON_RUN_AS_NODE=1 /usr/bin/benchline --version
  cp -a /opt/benchline "/tmp/installed/$channel"
done
if [[ "$format" == deb ]]; then apt-get purge -y benchline; else rpm -e benchline; fi
[[ ! -e /opt/benchline/benchline && ! -L /usr/bin/benchline && ! -e /usr/share/applications/benchline.desktop ]]
[[ ! -e /usr/share/icons/hicolor/256x256/apps/benchline.png ]]
grep -Fx preserved /home/test/.config/Benchline/sentinel
tar -C /tmp/installed -cf - stable nightly >&3
CONTAINER
  export BENCHLINE_EXECUTABLE="$scratch/$format/stable/benchline"
  node tests/desktop.mjs
  node tests/standards.mjs
  node tests/look.mjs
  node tests/channels.mjs
  BENCHLINE_EXECUTABLE="$scratch/$format/nightly/benchline" node tests/channels.mjs --nightly
  echo "Verified $image install, upgrade, removal and installed app workflows"
done
