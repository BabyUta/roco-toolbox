#!/usr/bin/env bash
# run-all.sh —— 一键跑全部验收套件（本机首选方式）。
#
# 为什么不用 node 版 run-all.js 的 spawnSync：
#   本机 node 装在隔离目录，父进程就是它自己时 spawn 会报 EBUSY；
#   而 execSync + `cmd /c` 又会「拒绝访问」。干脆由 bash 直接循环调 node —— 最稳。
#
# 用法：bash run-all.sh              跑全部
#       bash run-all.sh mutfilter    只跑名字含该串的
#       RUN_VERBOSE=1 bash run-all.sh  顺带打印每个套件的尾部输出

set -u
cd "$(dirname "$0")"

# ---- 找 node ----
# ⚠⚠ **别写死版本号**：本机 node 从 22.22.2-3 换到 22.22.2-6 时，写死的那条会让整套脚本
#   集体报「No such file or directory」—— 而错误信息看着像「脚本坏了 / 套件全挂」，很难查。
#   ROCO_NODE 可覆盖；否则按版本号从新到旧挑第一个存在的。
find_node() {
  if [ -n "${ROCO_NODE:-}" ] && [ -x "$ROCO_NODE" ]; then echo "$ROCO_NODE"; return; fi
  local base=/c/Users/Administrator/.workbuddy/binaries/node/versions
  local d
  for d in $(ls -d "$base"/*/ 2>/dev/null | sort -Vr); do
    if [ -x "${d}node.exe" ]; then echo "${d}node.exe"; return; fi
  done
  command -v node || echo node
}
NODE="$(find_node)"
export NODE_PATH="${NODE_PATH:-C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules}"

if ! "$NODE" --version >/dev/null 2>&1; then
  echo "找不到可用的 node：$NODE"
  echo "  设 ROCO_NODE 指向 node.exe，或确认 ~/.workbuddy/binaries/node/versions/ 下有版本目录"
  exit 1
fi

FILTER="${1:-}"
mkdir -p .run

SUITES=(
  mutfilter-check.js mutfilter-e2e.js mutverify.js
  imgretry-check.js imgcooldown-unit.js img-resolve-check.js
  egggroup-check.js yiseegg-check.js eggcdn-check.js eggfallback-check.js eggicon-check.js
  copyable-check.js pcscale-check.js autonic-check.js guide-step-check.js hotupdate-check.js
  seo-check.js
  ux-check.js
  topic-check.js topic-done-check.js topic-owned-check.js topic-namemap-check.js tophb-extra-check.js
  v114data-check.js petmodal-check.js catfilter-check.js compact-check.js
  size-check.js manual-size-check.js encyfix-check.js
  skill11-check.js skill12-check.js skill13-check.js
  grasstab-check.js appmenu-check.js grassmode-check.js
  pcapimport-check.js bigstore-check.js
  androidbridge-check.js
  strip-check.js
  ../audit/verify.js
  ../audit/e2e-page.js
)

# 「需要外部数据」的套件：解包目录不在就跑不了（换台机器就没有）。
# 缺失时**跳过且不计入失败**，但要显式提示，别让人以为它跑过了。
UNPACK_DIR="${ROCO_UNPACK:-D:/项目/roco解密/洛克王国世界_解包}"
SKIP_MISSING_DATA=(
  ../audit/verify.js        # 需要解包的官方配置表
  ../audit/e2e-page.js      # 同上（只在装了解包数据的机器上跑）
)

# 「探查型」脚本：只打印数据、不产出「通过/失败」计分，所以不算验收套件、
# 不参与 PASS/FAIL 统计；但值得定期跑一眼看数据是否合理。RUN_PROBES=1 才跑。
PROBES=(
  scale-check.js        # 宠物身高体重落在哪套刻度
  newpet-size-check.js  # v114 新精灵身高体重的覆盖情况
)

total_pass=0
total_fail=0
suite_cnt=0
declare -a FAILED

for f in "${SUITES[@]}"; do
  [ -f "$f" ] || continue
  if [ -n "$FILTER" ]; then case "$f" in *"$FILTER"*) ;; *) continue ;; esac; fi

  # 需要外部数据的套件：数据不在 → 跳过（不计失败），但要说清楚
  need_skip=0
  for s in "${SKIP_MISSING_DATA[@]}"; do
    if [ "$f" = "$s" ] && [ ! -d "$UNPACK_DIR" ]; then need_skip=1; fi
  done
  if [ "$need_skip" = "1" ]; then
    printf '  %-7s %-28s 跳过（缺 %s）\n' "SKIP" "$f" "$UNPACK_DIR"
    continue
  fi

  # ⚠ 日志名要用 basename —— 套件可能来自 ../audit/，直接拼路径会把日志写到别的目录
  base=$(basename "$f" .js)
  log=".run/${base}.log"
  "$NODE" "$f" > "$log" 2>&1
  suite_cnt=$((suite_cnt + 1))

  # 抓「通过 N 项，失败 M 项」
  line=$(grep -oE '通过[[:space:]]*[0-9]+[[:space:]]*项[，,][[:space:]]*失败[[:space:]]*[0-9]+[[:space:]]*项' "$log" | tail -1)
  if [ -n "$line" ]; then
    p=$(echo "$line" | grep -oE '通过[[:space:]]*[0-9]+' | grep -oE '[0-9]+')
    fl=$(echo "$line" | grep -oE '失败[[:space:]]*[0-9]+' | grep -oE '[0-9]+')
  else
    p=0; fl=1
  fi
  total_pass=$((total_pass + p))
  total_fail=$((total_fail + fl))

  if [ "$fl" -eq 0 ]; then
    printf '  %-7s %-28s 通过 %s\n' "PASS" "$f" "$p"
  else
    printf '  %-7s %-28s 通过 %s  失败 %s\n' "FAIL" "$f" "$p" "$fl"
    FAILED+=("$f")
  fi
  if [ "${RUN_VERBOSE:-0}" = "1" ]; then tail -3 "$log" | sed 's/^/        /'; fi
done

echo "------------------------------------------"
echo "套件 $suite_cnt 个 ｜ 断言 $total_pass 通过 / $total_fail 失败"
echo "=========================================="

if [ "$total_fail" -gt 0 ]; then
  echo "失败详情："
  for f in "${FAILED[@]:-}"; do
    [ -n "$f" ] || continue
    echo "  === $f"
    grep -E 'FAIL|✗|Error|错误' ".run/$(basename "$f" .js).log" | head -8 | sed 's/^/      /'
  done
  exit 1
fi

# 探查型脚本（只打印数据，无计分）——默认跳过，RUN_PROBES=1 时顺带跑
if [ "${RUN_PROBES:-0}" = "1" ]; then
  echo ""
  echo "---- 探查（不做断言，只看数据）----"
  for f in "${PROBES[@]}"; do
    [ -f "$f" ] || continue
    if [ -n "$FILTER" ]; then case "$f" in *"$FILTER"*) ;; *) continue ;; esac; fi
    "$NODE" "$f" > ".run/${f%.js}.log" 2>&1
    echo "  · $f  （详见 .run/${f%.js}.log）"
    head -4 ".run/${f%.js}.log" | sed 's/^/      /'
  done
fi
