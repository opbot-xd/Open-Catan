#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

DRY_RUN=0
CLEAN_DATA=0

usage() {
  cat <<'EOF'
Usage: ./clear.sh [options]

Clean regenerable dependencies, build outputs, and cache artifacts inside this repository.

Options:
  -n, --dry-run   List matching paths without deleting anything
  --data          Also remove local ./data directory (preserved by default)
  -h, --help      Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -n|--dry-run)
      DRY_RUN=1
      shift
      ;;
    --data)
      CLEAN_DATA=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

removed_count=0

remove_target() {
  local target="$1"
  [[ -e "$target" || -L "$target" ]] || return 0
  # Guard against ever operating outside ROOT_DIR
  case "$target" in
    "$ROOT_DIR"/*) ;;
    *)
      echo "Refusing to touch path outside repo: $target" >&2
      return 1
      ;;
  esac

  local rel="${target#"$ROOT_DIR"/}"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] $rel"
  else
    rm -rf -- "$target"
    echo "removed $rel"
  fi
  removed_count=$((removed_count + 1))
}

targets=(
  "$ROOT_DIR/node_modules"
  "$ROOT_DIR"/packages/*/node_modules
  "$ROOT_DIR/dist"
  "$ROOT_DIR"/packages/*/dist
  "$ROOT_DIR"/*.tsbuildinfo
  "$ROOT_DIR"/packages/*/*.tsbuildinfo
  "$ROOT_DIR/.vite"
  "$ROOT_DIR"/packages/*/.vite
  "$ROOT_DIR/coverage"
  "$ROOT_DIR/.cache"
  "$ROOT_DIR/.turbo"
)

for t in "${targets[@]}"; do
  remove_target "$t"
done

while IFS= read -r -d '' ds; do
  remove_target "$ds"
done < <(find "$ROOT_DIR" -path "$ROOT_DIR/.git" -prune -o -name '.DS_Store' -print0)

if [[ "$CLEAN_DATA" -eq 1 ]]; then
  remove_target "$ROOT_DIR/data"
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "Dry run complete: $removed_count target(s) matched."
else
  echo "Clean complete: removed $removed_count target(s)."
fi
