function validDate(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (!m) return null;
  const key = m.slice(1).join("-"),
    d = new Date(key + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === key
    ? key
    : null;
}

/** 本地时区的日期（YYYY-MM-DD）。日历按本地时间分日，不用 UTC。 */
function localDate(d = new Date()) {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/** 日期加减天数。 */
function addDays(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + n));
}

/** 严格 YYYY-MM-DD 且为真实日期，否则 null。 */
function exactDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? validDate(value)
    : null;
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** 周一 = 0 … 周日 = 6 */
function weekdayIndex(date) {
  const [y, m, d] = date.split("-").map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}

/** 「12月8日」 */
function monthDay(date) {
  return Number(date.slice(5, 7)) + "月" + Number(date.slice(8, 10)) + "日";
}

/**
 * 汇总账号写作跨度：写作天数、发布篇数、平均间隔、距上次更新天数。
 * @param {Array<{日期?: string}>} rows
 * @param {string} today YYYY-MM-DD
 */
function publishSummary(rows, today) {
  const dates = rows
    .map((r) => validDate(r["日期"]))
    .filter((d) => d && d <= today)
    .sort();
  if (!dates.length) return null;
  const dayMs = 86400000,
    first = dates[0],
    last = dates[dates.length - 1],
    published = dates.length,
    writingDays =
      Math.round(
        (Date.parse(today + "T00:00:00Z") - Date.parse(first + "T00:00:00Z")) /
          dayMs,
      ) + 1,
    daysSinceLast = Math.round(
      (Date.parse(today + "T00:00:00Z") - Date.parse(last + "T00:00:00Z")) /
        dayMs,
    ),
    avgDays = Math.max(1, Math.round(writingDays / published));
  return { writingDays, published, avgDays, daysSinceLast };
}

function calendar(rows, year, today) {
  const counts = {},
    articles = {};
  let missing = 0,
    future = 0;
  for (const r of rows) {
    const key = validDate(r["日期"]);
    if (!key) {
      missing++;
      continue;
    }
    if (key > today) {
      future++;
      continue;
    }
    if (+key.slice(0, 4) !== year) continue;
    counts[key] = (counts[key] || 0) + 1;
    (articles[key] ||= []).push(r["标题"]);
  }
  const start = new Date(Date.UTC(year, 0, 1)),
    end = new Date(Date.UTC(year + 1, 0, 1)),
    days = [];
  for (let d = start; d < end; d = new Date(+d + 86400000)) {
    const date = d.toISOString().slice(0, 10);
    days.push({
      date,
      count: counts[date] || 0,
      titles: articles[date] || [],
      future: date > today,
    });
  }
  const published = Object.values(counts).reduce((a, b) => a + b, 0),
    elapsed = days.filter((d) => !d.future).length;
  return {
    days,
    offset: start.getUTCDay(),
    published,
    activeDays: Object.keys(counts).length,
    weekly: elapsed ? (published / (elapsed / 7)).toFixed(1) : "0.0",
    missing,
    future,
  };
}
/**
 * 发布日历某月的条目。已发布 = 归档且发布时间不晚于今天；计划 = 草稿的发布时间，
 * 早于今天的标 overdue；没填发布时间的已发布文章只计数（undated），不进网格。
 * @param {{ metrics?: Array<Record<string, any>>, documents?: Array<object> }} st
 * @param {{ scope: "all"|string, year: number, month: number, today: string }} opts scope 为账号 id
 */
function monthEvents(st, { scope, year, month, today }) {
  const inScope = (id) => scope === "all" || id === scope;
  const prefix = year + "-" + String(month).padStart(2, "0") + "-";
  const byDate = new Map();
  const add = (date, item) => {
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(item);
  };
  let published = 0,
    planned = 0,
    undated = 0;
  const unscheduled = [];
  for (const r of st.metrics || []) {
    if (!inScope(r["账号"])) continue;
    const date = validDate(r["日期"]);
    if (!date) {
      undated++;
      continue;
    }
    if (date > today || !date.startsWith(prefix)) continue;
    published++;
    add(date, {
      kind: "published",
      path: r.path,
      title: r["标题"],
      account: r["账号"],
      date,
    });
  }
  for (const d of st.documents || []) {
    if (!inScope(d.account) || d.status === "final" || d.status === "archive")
      continue;
    const date = d.publishAt ? exactDate(d.publishAt) : null;
    if (!date) {
      unscheduled.push({ id: d.id, title: d.title, account: d.account });
      continue;
    }
    if (!date.startsWith(prefix)) continue;
    planned++;
    add(date, {
      kind: "planned",
      id: d.id,
      title: d.title,
      account: d.account,
      date,
      overdue: date < today,
    });
  }
  // 同一天：逾期 → 计划 → 已发布
  const rank = (it) => (it.kind === "published" ? 2 : it.overdue ? 0 : 1);
  for (const items of byDate.values()) items.sort((a, b) => rank(a) - rank(b));
  const days = [];
  for (let i = 1; i <= new Date(year, month, 0).getDate(); i++) {
    const date = prefix + String(i).padStart(2, "0");
    days.push({
      date,
      day: i,
      weekday: weekdayIndex(date),
      today: date === today,
      items: byDate.get(date) || [],
    });
  }
  return {
    year,
    month,
    offset: weekdayIndex(prefix + "01"),
    days,
    unscheduled,
    published,
    planned,
    undated,
  };
}

/**
 * 总览页数据：每个账号的统计、接下来 14 天的计划、最近发布 9 篇。
 * 「第 N 天」把今天算作第 1 天。
 * @param {{ accounts?: Array<object>, metrics?: Array<Record<string, any>>, documents?: Array<object> }} st
 * @param {{ today: string }} opts
 */
function overviewModel(st, { today }) {
  const dayMs = 86400000;
  const gap = (a, b) =>
    Math.round(
      (Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / dayMs,
    );
  const accounts = (st.accounts || []).map((a) => {
    let drafts = 0,
      unscheduled = 0,
      upcoming = 0,
      monthPublished = 0,
      last = null;
    for (const d of st.documents || []) {
      if (d.account !== a.id || d.status === "final" || d.status === "archive")
        continue;
      drafts++;
      const date = d.publishAt ? exactDate(d.publishAt) : null;
      if (!date) unscheduled++;
      else if (date >= today && date <= addDays(today, 6)) upcoming++;
    }
    for (const r of st.metrics || []) {
      if (r["账号"] !== a.id) continue;
      const date = validDate(r["日期"]);
      if (!date || date > today) continue;
      if (date.startsWith(today.slice(0, 7))) monthPublished++;
      if (!last || date > last) last = date;
    }
    const days = last ? gap(today, last) : null;
    return {
      id: a.id,
      label: a.label,
      avatar: a.avatar || "",
      mode: a.mode,
      drafts,
      unscheduled,
      upcoming,
      monthPublished,
      lastPublished:
        days === null
          ? null
          : days === 0
            ? "今天"
            : days === 1
              ? "昨天"
              : days + " 天前",
    };
  });
  const horizon = addDays(today, 13);
  const upcoming = [];
  for (const d of st.documents || []) {
    if (d.status === "final" || d.status === "archive") continue;
    const date = d.publishAt ? exactDate(d.publishAt) : null;
    if (!date || date > horizon) continue;
    upcoming.push({
      id: d.id,
      title: d.title,
      account: d.account,
      date,
      overdue: date < today,
    });
  }
  upcoming.sort(
    (x, y) =>
      (x.overdue ? 0 : 1) - (y.overdue ? 0 : 1) || x.date.localeCompare(y.date),
  );
  const recent = [];
  for (const r of st.metrics || []) {
    const date = validDate(r["日期"]);
    if (!date || date > today) continue;
    recent.push({ path: r.path, title: r["标题"], account: r["账号"], date });
  }
  recent.sort((x, y) => y.date.localeCompare(x.date));
  return { accounts, upcoming, recent: recent.slice(0, 9) };
}

/**
 * 发布对话框的默认值：日期沿用草稿里不晚于今天的计划日期，否则今天；
 * 文章分组配置了同步文件夹时返回分组名，否则 null。
 * @param {{ publishAt?: string|null, group?: string|null }} doc
 * @param {Record<string, { backupPath?: string }>} groups
 * @param {string} today
 */
function publishDefaults(doc, groups, today) {
  const planned = doc?.publishAt ? exactDate(doc.publishAt) : null;
  const group = typeof doc?.group === "string" ? doc.group.trim() : "";
  return {
    defaultDate: planned && planned <= today ? planned : today,
    syncGroup: group && groups?.[group]?.backupPath ? group : null,
  };
}
module.exports = {
  calendar,
  validDate,
  publishSummary,
  localDate,
  addDays,
  exactDate,
  WEEKDAYS,
  weekdayIndex,
  monthDay,
  monthEvents,
  overviewModel,
  publishDefaults,
};
