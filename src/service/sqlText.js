// Small SQL text helpers for the models. Values always go in as ? params;
// only whitelisted column names are ever written into the SQL text.

// LIKE pattern for a keyword. ESCAPE '|' as in e-assets-api (a backslash is
// unreliable under utf8mb4_unicode_ci); here % and _ are literal too.
function likePattern(keyword) {
  return `%${String(keyword).replace(/[|%_]/g, (c) => "|" + c)}%`;
}

// "(col1 LIKE ? ESCAPE '|' OR col2 LIKE ? ...)" and its params.
function keywordClause(columns, keyword) {
  const like = likePattern(keyword);
  return { sql: `(${columns.map((c) => `${c} LIKE ? ESCAPE '|'`).join(" OR ")})`, params: columns.map(() => like) };
}

// "EXISTS (an item of shipment `alias` whose name or note contains the
// keyword)" and its params: one row per shipment however many items match.
// `table`: the items table (the archive passes its own).
function itemKeywordClause(keyword, { table = "shipment_items", alias = "s" } = {}) {
  const like = likePattern(keyword);
  return {
    sql: `EXISTS (SELECT 1 FROM ${table} si WHERE si.shipment_id = ${alias}.shipment_id AND (si.item_name LIKE ? ESCAPE '|' OR si.note LIKE ? ESCAPE '|'))`,
    params: [like, like],
  };
}

// The shipment search boxes on the VIEW_FROM aliases: number, sender,
// receiver, their departments, item name / note, or "#id" of a draft.
function shipmentKeywordClause(keyword) {
  const like = likePattern(keyword);
  const cols = ["s.tracking_no", "s.sender_name", "s.receiver_name", "ds.department_name", "dr.department_name"];
  const idMatch = keyword.match(/^#?(\d+)$/);
  const items = itemKeywordClause(keyword);
  return {
    sql: `(${cols.map((c) => `${c} LIKE ? ESCAPE '|'`).join(" OR ")} OR ${items.sql}${idMatch ? " OR s.shipment_id = ?" : ""})`,
    params: [...cols.map(() => like), ...items.params, ...(idMatch ? [Number(idMatch[1])] : [])],
  };
}

// AND-ed conditions: const w = where(); w.add("s.status IN (?)", [list]);
// then `... ${w.sql} ...` with w.params.
function where() {
  const parts = [];
  const params = [];
  return {
    add(sql, values = []) {
      parts.push(sql);
      params.push(...values);
      return this;
    },
    get sql() {
      return parts.length ? `WHERE ${parts.join(" AND ")}` : "";
    },
    get and() {
      return parts.length ? ` AND ${parts.join(" AND ")}` : "";
    },
    params,
  };
}

module.exports = { likePattern, keywordClause, itemKeywordClause, shipmentKeywordClause, where };
