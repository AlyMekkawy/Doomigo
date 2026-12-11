"use client";

import { useMemo, useRef, useState, type PointerEvent } from "react";
import { Card } from "@/src/components/ui";
import { buildTimeline, toolGroup, type PromptEntry, type ToolGroup } from "@/src/features/ai-prompts/parse";
import { formatDate } from "@/src/lib/format";
import styles from "./timeline.module.css";

// Geometry, in SVG units. Marks are 10px across inside a 12px slot, and a day is 20px wide.
const COL = 20;
const SLOT = 12;
const R = 5;
const PAD = { left: 30, right: 8, top: 10, bottom: 26 };
const GROUPS: ToolGroup[] = ["Claude Code", "Other tools"];

type Tip = { x: number; y: number; date: string; entry: PromptEntry | null; count: number };

/** A short label for the axis: "4 Nov". */
const shortDay = (date: string) => formatDate(date).replace(/^\w{3} /, "").replace(/ \d{4}$/, "");

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** One mark for a prompt: a circle for Claude Code, a diamond for the other tools (shape backs up colour). */
function Mark({ group, cx, cy, faded }: { group: ToolGroup; cx: number; cy: number; faded: boolean }) {
  const common = { className: `${styles.mark} ${group === "Claude Code" ? styles.main : styles.other}`, "data-faded": faded || undefined, "aria-hidden": true } as const;
  return group === "Claude Code" ? (
    <circle {...common} cx={cx} cy={cy} r={R} />
  ) : (
    <polygon {...common} points={`${cx},${cy - R - 1} ${cx + R + 1},${cy} ${cx},${cy + R + 1} ${cx - R - 1},${cy}`} />
  );
}

/**
 * Every prompt as one mark, on the day it was logged: marks stack up each day's column, coloured by
 * tool group. The marks the filters match stay solid and the rest fade; pressing a day filters to it.
 */
export function Timeline({ entries, matching, day, onPickDay }: { entries: PromptEntry[]; matching: Set<number>; day: string; onPickDay: (date: string) => void }) {
  const { days, undated } = useMemo(() => buildTimeline(entries), [entries]);
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const frame = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  if (!days.length) return null;

  const busiest = days.reduce((best, d) => (d.ids.length > best.ids.length ? d : best), days[0]);
  const max = Math.max(5, busiest.ids.length);
  const plotH = max * SLOT + 6;
  const width = PAD.left + days.length * COL + PAD.right;
  const height = PAD.top + plotH + PAD.bottom;
  const base = PAD.top + plotH;
  const counts = GROUPS.map((g) => entries.filter((e) => toolGroup(e.tool) === g).length);
  const ticks = Array.from({ length: Math.floor(max / 5) }, (_, i) => (i + 1) * 5);
  const total = days.reduce((n, d) => n + d.ids.length, 0);
  // A label every week; the last day gets one only when it is far enough from the previous one not to touch it.
  const lastIndex = days.length - 1;
  const labelled = (i: number) => i % 7 === 0 || (i === lastIndex && lastIndex % 7 >= 4);

  // Which mark is under the pointer: the day column it is in, then the slot it is level with. The
  // whole column is the target, so a 10px mark is easy to hit.
  function point(event: PointerEvent<SVGRectElement>, index: number) {
    const box = svg.current?.getBoundingClientRect();
    const host = frame.current?.getBoundingClientRect();
    if (!box || !host) return;
    const scale = box.width / width;
    const slot = Math.floor((base - (event.clientY - box.top) / scale) / SLOT);
    const ids = days[index].ids;
    const id = ids[Math.min(ids.length - 1, Math.max(0, slot))];
    setTip({ x: event.clientX - host.left, y: event.clientY - host.top, date: days[index].date, entry: id === undefined ? null : (byId.get(id) ?? null), count: ids.length });
  }

  return (
    <Card as="section" aria-labelledby="timeline-title" className={styles.card}>
      <div className={styles.head}>
        <h2 id="timeline-title" className={styles.title}>Prompts by day</h2>
        <ul className={styles.legend} aria-label="Legend">
          {GROUPS.map((g, i) => (
            <li key={g}>
              <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true">
                {g === "Claude Code" ? <circle r={R} className={styles.main} /> : <polygon points={`0,${-R - 1} ${R + 1},0 0,${R + 1} ${-R - 1},0`} className={styles.other} />}
              </svg>
              {g} <span className={styles.muted}>({counts[i]})</span>
            </li>
          ))}
        </ul>
      </div>
      <p className={styles.summary}>
        {plural(total, "prompt", "prompts")} over {plural(days.length, "day", "days")}. Busiest day: {formatDate(busiest.date)} with {busiest.ids.length}.
        {undated ? ` ${plural(undated, "prompt has", "prompts have")} no date and isn't shown.` : ""} Press a day to show only its prompts.
      </p>

      <div ref={frame} className={styles.frame} onPointerLeave={() => setTip(null)}>
        <div className={styles.scroll}>
          <svg ref={svg} viewBox={`0 0 ${width} ${height}`} width={width} className={styles.chart} role="group" aria-label="Timeline of prompts, one mark per prompt">
            {ticks.map((n) => (
              <g key={n}>
                <line className={styles.grid} x1={PAD.left} x2={width - PAD.right} y1={base - n * SLOT} y2={base - n * SLOT} />
                <text className={styles.tick} x={PAD.left - 6} y={base - n * SLOT + 4} textAnchor="end">{n}</text>
              </g>
            ))}
            <line className={styles.axis} x1={PAD.left} x2={width - PAD.right} y1={base} y2={base} />
            <text className={styles.tick} x={PAD.left - 6} y={base + 4} textAnchor="end">0</text>

            {days.map((d, i) => {
              const x = PAD.left + i * COL;
              const picked = d.date === day;
              return (
                <g key={d.date}>
                  {picked ? <rect className={styles.picked} x={x} y={PAD.top} width={COL} height={plotH} /> : null}
                  {labelled(i) ? <text className={styles.tick} x={x + COL / 2} y={base + 16} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} dx={i === 0 ? -COL / 2 + 2 : i === days.length - 1 ? COL / 2 - 2 : 0}>{shortDay(d.date)}</text> : null}
                  {d.ids.map((id, k) => (
                    <Mark key={id} group={toolGroup(byId.get(id)!.tool)} cx={x + COL / 2} cy={base - 1 - SLOT / 2 - k * SLOT} faded={!matching.has(id)} />
                  ))}
                  {d.ids.length ? (
                    <rect
                      className={styles.hit}
                      x={x}
                      y={PAD.top}
                      width={COL}
                      height={plotH}
                      tabIndex={0}
                      role="button"
                      aria-pressed={picked}
                      aria-label={`${formatDate(d.date)}: ${plural(d.ids.length, "prompt", "prompts")}. ${picked ? "Press to show every day" : "Press to show only this day"}`}
                      onPointerMove={(e) => point(e, i)}
                      onFocus={() => setTip({ x: x * (svg.current ? svg.current.getBoundingClientRect().width / width : 1) + COL, y: 8, date: d.date, entry: null, count: d.ids.length })}
                      onBlur={() => setTip(null)}
                      onClick={() => onPickDay(picked ? "" : d.date)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onPickDay(picked ? "" : d.date);
                        }
                      }}
                    />
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>

        {tip ? (
          <div role="tooltip" className={styles.tip} style={{ left: tip.x, top: tip.y }}>
            <strong className={styles.tipValue}>{formatDate(tip.date)} · {plural(tip.count, "prompt", "prompts")}</strong>
            {tip.entry ? (
              <>
                <span className={styles.tipLine}>{tip.entry.student} · {tip.entry.tool}</span>
                <span className={styles.tipLine}>{tip.entry.requirement}</span>
                <span className={styles.tipText}>{tip.entry.prompt.slice(0, 160)}{tip.entry.prompt.length > 160 ? "…" : ""}</span>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
