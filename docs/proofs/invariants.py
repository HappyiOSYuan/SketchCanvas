"""不变量的机器证明（Z3）。证明的是下面按源码写出的数学模型（实数 / 整数，不含浮点舍入），不是 TypeScript 代码本身；
代码与模型是否一致由 *.prop.test.ts 抽样检查。改了对应函数要同步改这里。

运行：python3 -m venv /tmp/z3 && /tmp/z3/bin/pip install z3-solver && /tmp/z3/bin/python docs/proofs/invariants.py
prove：否定命题不可满足（unsat）才算证明；refute：期望找到反例。任何一条不符合预期就以退出码 1 结束。
"""
import itertools
import sys
from z3 import If, Int, Not, Or, Real, Reals, Solver, ToInt, ToReal, sat, unsat

bad = 0


def report(ok, kind, name, extra=""):
    global bad
    bad += not ok
    print(f"{'通过' if ok else '失败'} [{kind}] {name}{extra}")


def solve(assumptions, claim):
    s = Solver()
    s.set("timeout", 20000)
    s.add(*assumptions, Not(claim))
    return s, s.check()


def prove(name, assumptions, claim):
    # 前提自相矛盾时什么都能「证明」，先排除
    pre = Solver()
    pre.add(*assumptions)
    vacuous = pre.check() != sat
    s, r = solve(assumptions, claim)
    report(r == unsat and not vacuous, "证明", name, "" if r == unsat else f"：{r} {s.model() if r == sat else ''}")


def refute(name, assumptions, claim):
    s, r = solve(assumptions, claim)
    report(r == sat, "反例", name, f"：{s.model()}" if r == sat else f"：{r}")


def ceil_to(v, g):  # Math.ceil(v / g) * g
    return -ToReal(ToInt(-v / g)) * g


def round_to(v, g):  # Math.round(v / g) * g（.5 向上，与 JS 相同）
    return ToReal(ToInt(v / g + Real_half)) * g


Real_half = 0.5
G = 24  # align.ts 的 GRID；网格取常数，Z3 才能保持线性

# ---------- align.ts resolveOverlaps ----------
# 归纳步：need = max(o.y + o.h + gap)，对所有 x 重叠且已放好的 o。新卡放下后与任意一张这样的 o 不重叠；
# 已放好的卡不再移动，所以对卡数归纳得到全体两两成立。
y, need, oy, oh, gap = Reals("y need oy oh gap")
new_y = If(y < need, ceil_to(need, G), y)
prove("resolveOverlaps：新卡顶边 ≥ 任一同列已放卡的底边 + gap（归纳步）", [need >= oy + oh + gap], new_y >= oy + oh + gap)
prove("resolveOverlaps：只会下移，不会上移", [], new_y >= y)
prove("resolveOverlaps：满足间距的卡不动（幂等）", [y >= need], new_y == y)
prove("resolveOverlaps：下移不超过必要距离 + 一格", [y < need], new_y < need + G)

# ---------- align.ts alignRows（行内） ----------
bx, edge, w = Reals("bx edge w")
want = If(round_to(bx, G) >= edge + gap, round_to(bx, G), edge + gap)
rx = round_to(want, G)
out_x = If(rx < want, rx + G, rx)
prove("alignRows：同一行相邻两卡间距 ≥ gap（归纳步）", [w > 0], out_x >= edge + gap)
k = Int("k")
prove("alignRows：结果落在网格上", [k == ToInt(want / G + Real_half)], Or(out_x == ToReal(k) * G, out_x == ToReal(k + 1) * G))
# 不同行之间没有保证：同一列、中心差 ≥ 较矮者一半就分成两行，但两张卡仍可能纵向重叠
y1, h1, y2, h2 = Reals("y1 h1 y2 h2")
absd = lambda a: If(a < 0, -a, a)
minh = If(h1 < h2, h1, h2)
refute("alignRows：任意输入两两不重叠（不成立：只保证同一行内）",
       [h1 >= 20, h2 >= 20, h1 <= 400, h2 <= 400, y1 == 0, y2 >= 0, absd((y1 + h1 / 2) - (y2 + h2 / 2)) >= minh / 2],
       round_to(y2, G) >= round_to(y1, G) + h1)
# store.ts 拆图时的实际调用：不同行之间先留了 GAP_Y = 120，取整后仍不重叠
prove("alignRows：行间预留 120 时，取整后不同行仍不重叠", [h1 > 0, y2 >= y1 + h1 + 120], round_to(y2, G) >= round_to(y1, G) + h1 + 120 - G)

# ---------- align.ts alignSnap ----------
d, thr = Reals("d thr")
prove("alignSnap：命中参考线时位移 ≤ 阈值；没命中时位移 ≤ 半格", [thr >= 0, Or(absd(d) <= thr, d == round_to(y, G) - y)],
      Or(absd(d) <= thr, absd(d) <= G / 2))

# ---------- geometry.ts curve ----------
# u = 1/2：B = (p0 + 3c1 + 3c2 + p3) / 8；两控制点各平移 n·bend/0.75
p0, c1, c2, p3, n, bend = Reals("p0 c1 c2 p3 n bend")
mid = lambda a, b: (p0 + 3 * a + 3 * b + p3) / 8
o = n * (bend * 4 / 3)
prove("curve：bend 让中点恰好平移 bend·法向，端点不动", [], mid(c1 + o, c2 + o) - mid(c1, c2) == n * bend)

# ---------- growFrom.ts growDelta ----------
fl, tl, fw, tw, org = Reals("fl tl fw tw org")
s0 = Real("s0")
prove("growDelta：变换后左上角落在来源左上角", [s0 > 0], (tl - org) * s0 + org + (fl - s0 * tl + (s0 - 1) * org) == fl)
prove("growDelta：未触下限时宽度等于来源宽度", [tw > 0, fw > 0, s0 * tw == fw], ((tl + tw) - org) * s0 + org - ((tl - org) * s0 + org) == fw)

# ---------- 有限状态：穷举就是证明 ----------
GATES = ["design", "code", "accept"]
RANK = {"info": 0, "warn": 1, "error": 2}


def gate_level(level, own, at, is_s12, warn_before):  # check.ts applyGate
    if level != "error" or is_s12 or own is None or GATES.index(own) <= at:
        return level
    return "warn" if warn_before else "info"


ok = all(
    RANK[gate_level(l, own, a, s12, wb)] <= RANK[gate_level(l, own, a + 1, s12, wb)]
    and gate_level(l, own, 2, s12, wb) == l
    for l, own, a, s12, wb in itertools.product(RANK, [None, *GATES], (0, 1), (False, True), (False, True))
)
report(ok, "穷举", "applyGate：级别随门单调不降，验收门保留原级别（全部 96 种组合）")


def decide(disk, known, current, dirty):  # externalChange.ts
    if disk is None or disk == known or disk == current:
        return "ignore"
    return "ask" if dirty else "reload"


# 只比较相等关系，3 个不同的值已覆盖全部相等模式
ok = all(
    not (dirty and decide(dk, kn, cu, dirty) == "reload") and (decide(dk, kn, cu, dirty) != "ignore" or dk in (None, kn, cu))
    for dk, kn, cu, dirty in itertools.product([None, 0, 1, 2], range(3), range(3), (False, True))
)
report(ok, "穷举", "decideExternal：有未保存改动时绝不直接重载；真的变了绝不忽略")


def hist_ok(ops, limit):  # history.ts：状态 = 整数，push 产生新状态；key 相同视为合并
    undo, redo, cur, fresh = [], [], 0, 0
    for op in ops:
        if op in ("p", "m"):
            fresh += 1
            before, cur = cur, fresh
            if op == "m" and undo and undo[-1][2] == "m":
                undo[-1] = (undo[-1][0], cur, "m")
            else:
                undo.append((before, cur, op))
                if len(undo) > limit:
                    undo.pop(0)
            redo = []
        elif op == "u" and undo:
            e = undo.pop(); redo.append(e)
            if e[1] != cur: return False
            cur = e[0]
        elif op == "r" and redo:
            e = redo.pop(); undo.append(e)
            if e[0] != cur: return False
            cur = e[1]
        if any(a[1] != b[0] for a, b in zip(undo, undo[1:])) or (undo and undo[-1][1] != cur) or len(undo) > limit:
            return False
    return True


ok = all(hist_ok(ops, limit) for limit in (1, 2, 3) for m in range(1, 9) for ops in itertools.product("pmur", repeat=m))
report(ok, "有界穷举", "History：撤销 / 重做总回到相邻快照、链不断、不超上限（全部 ≤ 8 步操作序列，上限 1–3）")

print("全部符合预期" if not bad else f"{bad} 条不符合预期")
sys.exit(1 if bad else 0)
