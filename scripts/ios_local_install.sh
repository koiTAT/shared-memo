#!/bin/bash
# Optional automated local iOS install for Shared Memo (macOS + Xcode + iPhone).
#
# What it does:
#   1. Auto-detects your Apple Development Team ID and a connected iPhone.
#   2. Generates a build in a temporary folder with your chosen bundle id
#      (or uses the committed Xcode project when the default bundle id is used).
#   3. Builds with -allowProvisioningUpdates and installs to the iPhone via
#      `xcrun devicectl`, optionally launching the app.
#
# Requirements:
#   - macOS, Xcode with iOS platform installed, an unlocked/trusted iPhone
#   - Apple ID signed into Xcode (free Personal Team is fine; 7-day expiry)
#   - xcodegen (`brew install xcodegen`) when using --bundle-id
#   - If your existing provisioning profile is about to expire, the script
#     moves that cached profile aside so Xcode can request a fresh one.
#
# Usage:
#   scripts/ios_local_install.sh [options]
#
# Options:
#   --team-id ID       Apple Development Team ID (default: auto-detect)
#   --bundle-id ID     App bundle id (default: com.example.sharedmemo)
#   --device UDID      iPhone UDID (default: first available iPhone)
#   --derived-data DIR Build output directory (default: /tmp/sharedmemo-derived)
#   --build-only       Build only; do not install
#   --launch           Launch the app after installing
#   --dry-run          Print the plan and exit without building
#   --force-profile-refresh  Move cached provisioning profile aside even if
#                            it does not look close to expiry
#   -h, --help         Show this help
#
# Re-run the same command after ~7 days (free Apple account) to re-sign/reinstall.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IOS_DIR="$ROOT/ios"
BUNDLE_ID="${BUNDLE_ID:-com.example.sharedmemo}"
DEFAULT_BUNDLE_ID="com.example.sharedmemo"
TEAM_ID="${DEVELOPMENT_TEAM:-${TEAM_ID:-}}"
DEVICE="${DEVICE_UDID:-${DEVICE:-}}"
DERIVED="${DERIVED_DATA:-/tmp/sharedmemo-derived}"
LAUNCH=0
BUILD_ONLY=0
DRY_RUN=0
FORCE_PROFILE_REFRESH=0
XCODEGEN_BIN="${XCODEGEN:-}"

usage() { sed -n '2,36p' "$0" | sed 's/^# \{0,1\}//'; }

die() { echo "错误：$*" >&2; exit 1; }
say() { echo "==> $*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --team-id) [ $# -ge 2 ] || die "--team-id 需要参数"; TEAM_ID="$2"; shift 2 ;;
    --bundle-id) [ $# -ge 2 ] || die "--bundle-id 需要参数"; BUNDLE_ID="$2"; shift 2 ;;
    --device) [ $# -ge 2 ] || die "--device 需要参数"; DEVICE="$2"; shift 2 ;;
    --derived-data) [ $# -ge 2 ] || die "--derived-data 需要参数"; DERIVED="$2"; shift 2 ;;
    --build-only) BUILD_ONLY=1; shift ;;
    --launch) LAUNCH=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --force-profile-refresh) FORCE_PROFILE_REFRESH=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（用 --help 查看用法）" ;;
  esac
done

[[ "$BUNDLE_ID" =~ ^[A-Za-z0-9][A-Za-z0-9.-]+$ ]] || die "bundle id 不合法：$BUNDLE_ID"
[[ "$BUNDLE_ID" != "$DEFAULT_BUNDLE_ID" ]] || cat >&2 <<'WARN'
提示：当前使用示例 bundle id com.example.sharedmemo。首次安装建议通过
  --bundle-id com.yourname.sharedmemo
改成你自己的唯一反向域名，避免与别人的 App ID 冲突。
WARN

command -v xcodebuild >/dev/null || die "找不到 xcodebuild（请安装 Xcode 并运行 xcode-select）"
command -v xcrun >/dev/null || die "找不到 xcrun"
command -v security >/dev/null || die "找不到 security（需要 macOS）"

# ---- 1. Team ID ------------------------------------------------------------
if [ -z "$TEAM_ID" ]; then
  TEAM_ID="$(security find-certificate -a -c 'Apple Development' -p 2>/dev/null \
    | openssl x509 -noout -subject 2>/dev/null \
    | sed -n 's/.*OU=\([A-Z0-9][A-Z0-9]*\).*/\1/p' | head -1 || true)"
fi
[ -n "$TEAM_ID" ] || die "未能自动识别 Apple Development Team ID。请在 Xcode → Settings → Accounts 登录 Apple ID，或传入 --team-id <TEAM_ID>。"
[[ "$TEAM_ID" =~ ^[A-Z0-9]+$ ]] || die "Team ID 格式不对：$TEAM_ID"

# ---- 2. Device -------------------------------------------------------------
if [ -z "$DEVICE" ]; then
  DEVICE="$(xcrun devicectl list devices 2>/dev/null \
    | awk '/iPhone/ && /available/ { for (i=1; i<=NF; i++) if ($i ~ /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}$/) { print $i; exit } }' || true)"
fi
[ -n "$DEVICE" ] || die "找不到可用的 iPhone。请解锁、信任并连接设备，或用 --device <UDID> 指定（xcrun devicectl list devices）。"

# ---- 3. XcodeGen / project --------------------------------------------------
if [ -z "$XCODEGEN_BIN" ]; then
  if command -v xcodegen >/dev/null; then
    XCODEGEN_BIN="$(command -v xcodegen)"
  fi
fi
USE_COMMITTED_PROJECT=0
if [ -z "$XCODEGEN_BIN" ]; then
  if [ "$BUNDLE_ID" = "$DEFAULT_BUNDLE_ID" ] && [ -d "$IOS_DIR/MemoPhone.xcodeproj" ]; then
    USE_COMMITTED_PROJECT=1
  else
    die "需要 xcodegen 来生成带自定义 bundle id 的工程：brew install xcodegen（或将 XCODEGEN=/path/to/xcodegen 传入）。"
  fi
fi

WORK=""
cleanup() { [ -n "$WORK" ] && rm -rf "$WORK"; }
trap cleanup EXIT

if [ "$USE_COMMITTED_PROJECT" = "1" ]; then
  PROJECT="$IOS_DIR/MemoPhone.xcodeproj"
else
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/sharedmemo-ios-install.XXXXXX")"
  for part in MemoPhone ShareExtension SharedMemoWidget UITests; do
    rsync -a "$IOS_DIR/$part" "$WORK/"
  done
  cp "$IOS_DIR/project.yml" "$WORK/project.yml"
  # Only bundle ids change; the rest of project.yml stays as committed.
  perl -pi -e "s/com\\.example\\.sharedmemo/${BUNDLE_ID}/g" "$WORK/project.yml"
  (cd "$WORK" && "$XCODEGEN_BIN" generate --spec project.yml >/dev/null)
  PROJECT="$WORK/MemoPhone.xcodeproj"
fi

APP="$DERIVED/Build/Products/Debug-iphoneos/SharedMemo.app"
PROFILE="$APP/embedded.mobileprovision"
BUILD_LOG="$DERIVED/ios-install-build.log"

echo "============================================================"
echo " Shared Memo — iOS 本地自动安装"
echo "============================================================"
echo "Team ID     : $TEAM_ID"
echo "Bundle ID   : $BUNDLE_ID"
echo "Device      : $DEVICE"
echo "Project     : $PROJECT"
echo "DerivedData : $DERIVED"
echo "Action      : $([ "$BUILD_ONLY" = "1" ] && echo '仅构建' || echo '构建并安装')$([ "$LAUNCH" = "1" ] && echo ' + 启动 App')"
echo "============================================================"

if [ "$DRY_RUN" = "1" ]; then
  say "dry-run：未执行构建或安装。"
  exit 0
fi

# ---- 4. Near-expiry profile cache ------------------------------------------
if [ -f "$PROFILE" ]; then
  EXP_RAW="$(security cms -D -i "$PROFILE" 2>/dev/null | plutil -extract ExpirationDate raw - 2>/dev/null || true)"
  if [ -n "$EXP_RAW" ]; then
    EXP_EPOCH="$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$EXP_RAW" +%s 2>/dev/null || echo 0)"
    NOW_EPOCH="$(date -u +%s)"
    if [ "$EXP_EPOCH" -gt 0 ] && { [ "$FORCE_PROFILE_REFRESH" = "1" ] || [ $((EXP_EPOCH - NOW_EPOCH)) -le $((5 * 86400)) ]; }; then
      OLD_UUID="$(security cms -D -i "$PROFILE" 2>/dev/null | plutil -extract UUID raw - 2>/dev/null || true)"
      if [ -n "$OLD_UUID" ]; then
        for cached in \
          "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/${OLD_UUID}.mobileprovision" \
          "$HOME/Library/MobileDevice/Provisioning Profiles/${OLD_UUID}.mobileprovision"; do
          if [ -f "$cached" ]; then
            backup="/tmp/provisioning-profile-backup-${OLD_UUID}-$(date +%s).mobileprovision"
            mv "$cached" "$backup"
            say "旧描述文件即将到期，已移走缓存以便 Xcode 重新签发：$backup"
          fi
        done
      fi
    fi
  fi
fi

# ---- 5. Build ---------------------------------------------------------------
say "开始构建（首次需要 Xcode 签发/更新描述文件，请保持 iPhone 解锁并联网）…"
mkdir -p "$DERIVED"
if ! xcodebuild build \
  -project "$PROJECT" \
  -scheme MemoPhone \
  -configuration Debug \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED" \
  -allowProvisioningUpdates \
  -allowProvisioningDeviceRegistration \
  DEVELOPMENT_TEAM="$TEAM_ID" \
  CODE_SIGN_STYLE=Automatic >"$BUILD_LOG" 2>&1; then
  echo "构建失败，日志末尾：" >&2
  tail -40 "$BUILD_LOG" >&2 || true
  die "xcodebuild 失败。请检查 Xcode 是否登录 Apple ID、Team ID 是否正确、设备是否解锁。完整日志：$BUILD_LOG"
fi
[ -d "$APP" ] || die "构建成功但找不到 $APP"
say "构建完成：$APP"

if [ -f "$PROFILE" ]; then
  NEW_EXP="$(security cms -D -i "$PROFILE" 2>/dev/null | plutil -extract ExpirationDate raw - 2>/dev/null || true)"
  [ -n "$NEW_EXP" ] && echo "描述文件到期：${NEW_EXP}（UTC）"
fi

if [ "$BUILD_ONLY" = "1" ]; then
  say "仅构建模式：已跳过安装。App 位于 $APP"
  exit 0
fi

# ---- 6. Install (and optional launch) ---------------------------------------
say "安装到 iPhone（设备需解锁）…"
if ! xcrun devicectl device install app --device "$DEVICE" "$APP" >/tmp/sharedmemo-ios-install.log 2>&1; then
  tail -20 /tmp/sharedmemo-ios-install.log >&2 || true
  die "安装失败。请确认 iPhone 已解锁、已信任此电脑，然后重试。"
fi
say "已安装：$BUNDLE_ID → $DEVICE"

if [ "$LAUNCH" = "1" ]; then
  say "启动 App…"
  xcrun devicectl device process launch --device "$DEVICE" "$BUNDLE_ID" >/dev/null 2>&1 || echo "提示：自动启动失败，请手动点开「共享备忘录」。" >&2
fi

cat <<EOF

完成。免费 Apple 账号签名的 App 通常约 7 天后失效；
到期前重新运行同一命令即可续签并覆盖安装：

  scripts/ios_local_install.sh --team-id $TEAM_ID --bundle-id $BUNDLE_ID --launch

EOF
