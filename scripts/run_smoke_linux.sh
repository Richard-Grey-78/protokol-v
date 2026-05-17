#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   bash scripts/run_smoke_linux.sh [iterations] [delay_seconds] [skip_build]
#
# Example:
#   bash scripts/run_smoke_linux.sh 50 5 false

PROJECT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ITERATIONS="${1:-50}"
DELAY_SECONDS="${2:-5}"
SKIP_BUILD="${3:-false}"

if ! command -v npm >/dev/null 2>&1; then
  echo "npm not found"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "node not found"
  exit 1
fi

LOGS_ROOT="${PROJECT_PATH}/logs/smoke"
RUN_STAMP="$(date +%Y%m%d-%H%M%S)"
RUN_DIR="${LOGS_ROOT}/${RUN_STAMP}"
mkdir -p "${RUN_DIR}"

cd "${PROJECT_PATH}"

if [[ "${SKIP_BUILD}" != "true" ]]; then
  echo "[prep] npm run check"
  npm run check
  echo "[prep] npm run build"
  npm run build
fi

SUCCESS=0
BLOCKED=0
DEGRADED=0
FAILURES=0

for ((i=1; i<=ITERATIONS; i++)); do
  LOG_PATH="${RUN_DIR}/run-$(printf "%03d" "${i}").log"
  echo "[run ${i}/${ITERATIONS}] npm run demo"
  OUTPUT="$(npm run demo 2>&1 || true)"
  printf "%s\n" "${OUTPUT}" > "${LOG_PATH}"

  if grep -Eq "Session start blocked|BLOCKED_UNSAFE" "${LOG_PATH}"; then
    BLOCKED=$((BLOCKED + 1))
  elif grep -Eq 'Session started:|\"state\": \"ACTIVE\"' "${LOG_PATH}" && grep -Eq '"state": "ACTIVE"' "${LOG_PATH}"; then
    SUCCESS=$((SUCCESS + 1))
  elif grep -Eq 'Session started:|\"state\": \"DEGRADED\"' "${LOG_PATH}" && grep -Eq '"state": "DEGRADED"' "${LOG_PATH}"; then
    DEGRADED=$((DEGRADED + 1))
  else
    FAILURES=$((FAILURES + 1))
  fi

  if [[ "${i}" -lt "${ITERATIONS}" ]]; then
    sleep "${DELAY_SECONDS}"
  fi
done

SUMMARY_PATH="${RUN_DIR}/summary.json"
cat > "${SUMMARY_PATH}" <<EOF
{
  "startedAt": "$(date -Iseconds)",
  "iterations": ${ITERATIONS},
  "success": ${SUCCESS},
  "degraded": ${DEGRADED},
  "blocked": ${BLOCKED},
  "failures": ${FAILURES},
  "endedAt": "$(date -Iseconds)"
}
EOF

echo "Smoke finished."
echo "Logs: ${RUN_DIR}"
echo "Summary: ${SUMMARY_PATH}"
echo "success=${SUCCESS} degraded=${DEGRADED} blocked=${BLOCKED} failures=${FAILURES}"
