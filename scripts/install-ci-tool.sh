#!/bin/sh
# Install a pinned CI tool into ~/.local/bin and add it to PATH on GitHub.
# The SHA-256 values come from the GitHub release assets.
# Usage: install-ci-tool.sh actionlint|zizmor|gitleaks
set -eu

tool=${1:?usage: install-ci-tool.sh actionlint|zizmor|gitleaks}
case "$(uname -m)" in
  x86_64) arch=x86_64 ;;
  aarch64 | arm64) arch=aarch64 ;;
  *) echo "unsupported machine: $(uname -m)" >&2; exit 1 ;;
esac

case "$tool" in
  actionlint)
    version=1.7.7
    if [ "$arch" = x86_64 ]; then
      file=actionlint_${version}_linux_amd64.tar.gz
      sha=023070a287cd8cccd71515fedc843f1985bf96c436b7effaecce67290e7e0757
    else
      file=actionlint_${version}_linux_arm64.tar.gz
      sha=401942f9c24ed71e4fe71b76c7d638f66d8633575c4016efd2977ce7c28317d0
    fi
    url="https://github.com/rhysd/actionlint/releases/download/v${version}/${file}"
    ;;
  zizmor)
    version=1.33.1
    file="zizmor-${arch}-unknown-linux-gnu.tar.gz"
    if [ "$arch" = x86_64 ]; then
      sha=3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43
    else
      sha=aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35
    fi
    url="https://github.com/zizmorcore/zizmor/releases/download/v${version}/${file}"
    ;;
  gitleaks)
    version=8.30.1
    if [ "$arch" = x86_64 ]; then
      file=gitleaks_${version}_linux_x64.tar.gz
      sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
    else
      file=gitleaks_${version}_linux_arm64.tar.gz
      sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080
    fi
    url="https://github.com/gitleaks/gitleaks/releases/download/v${version}/${file}"
    ;;
  *) echo "unknown tool: $tool" >&2; exit 1 ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/$file" "$url"
echo "$sha  $tmp/$file" | sha256sum -c -
tar -xzf "$tmp/$file" -C "$tmp" "$tool"
mkdir -p "$HOME/.local/bin"
install -m 755 "$tmp/$tool" "$HOME/.local/bin/$tool"
if [ -n "${GITHUB_PATH:-}" ]; then
  echo "$HOME/.local/bin" >> "$GITHUB_PATH"
fi
"$HOME/.local/bin/$tool" --version
