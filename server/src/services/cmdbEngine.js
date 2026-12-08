const { queryAll, queryOne, parseJson } = require('../db');

/**
 * Checks if adding directed edge (sourceId -> targetId) would introduce a cycle.
 * Since source depends on target, a cycle exists if target can already reach source.
 */
function wouldCreateCycle(sourceId, targetId, tenantId = 'default') {
  if (Number(sourceId) === Number(targetId)) return true;
  const rels = queryAll('SELECT source_ci_id, target_ci_id FROM cmdb_relations WHERE tenant_id = ?', tenantId);
  const adj = new Map();
  for (const r of rels) {
    if (!adj.has(r.source_ci_id)) adj.set(r.source_ci_id, []);
    adj.get(r.source_ci_id).push(r.target_ci_id);
  }
  const visited = new Set();
  const stack = [Number(targetId)];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (curr === Number(sourceId)) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const nxt of adj.get(curr) || []) {
      stack.push(nxt);
    }
  }
  return false;
}

/**
 * Computes up to `maxHops` upstream blast radius (who depends on this CI directly or transitively)
 * and downstream dependencies (what this CI relies on).
 * Edge semantics: source_ci_id DEPENDS_ON / HOSTED_ON target_ci_id.
 * Therefore, if target_ci_id fails, fault propagates UPWARD to source_ci_id!
 */
function computeImpactAnalysis(ciId, maxHops = 5, tenantId = 'default') {
  const rootId = Number(ciId);
  const cis = queryAll(
    `SELECT c.*, cls.code AS class_code, cls.name AS class_name, cls.icon AS class_icon,
            sg.name AS owner_group_name, u.full_name AS owner_user_name
     FROM cmdb_cis c
     LEFT JOIN cmdb_classes cls ON cls.id = c.class_id
     LEFT JOIN support_groups sg ON sg.id = c.owner_group_id
     LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE c.tenant_id = ?`,
    tenantId
  );
  const ciMap = new Map(cis.map((c) => [Number(c.id), { ...c, attributes: parseJson(c.attributes_json, {}) }]));
  const rootCi = ciMap.get(rootId);
  if (!rootCi) return null;

  const rels = queryAll('SELECT * FROM cmdb_relations WHERE tenant_id = ?', tenantId);
  const reverseAdj = new Map(); // target -> [{ source, rel }] (fault propagation upward)
  const forwardAdj = new Map(); // source -> [{ target, rel }] (downstream dependencies)
  for (const r of rels) {
    const s = Number(r.source_ci_id);
    const t = Number(r.target_ci_id);
    if (!reverseAdj.has(t)) reverseAdj.set(t, []);
    reverseAdj.get(t).push({ id: s, rel: r });
    if (!forwardAdj.has(s)) forwardAdj.set(s, []);
    forwardAdj.get(s).push({ id: t, rel: r });
  }

  // BFS upward for Blast Radius
  const upstreamVisited = new Map([[rootId, 0]]);
  const impactedEdgeIds = new Set();
  const queue = [{ id: rootId, hop: 0 }];
  while (queue.length > 0) {
    const { id, hop } = queue.shift();
    if (hop >= maxHops) continue;
    for (const edge of reverseAdj.get(id) || []) {
      impactedEdgeIds.add(edge.rel.id);
      if (!upstreamVisited.has(edge.id)) {
        upstreamVisited.set(edge.id, hop + 1);
        queue.push({ id: edge.id, hop: hop + 1 });
      }
    }
  }

  const impactedNodes = [];
  for (const [id, hop] of upstreamVisited.entries()) {
    if (id === rootId) continue;
    const node = ciMap.get(id);
    if (node) impactedNodes.push({ ...node, hop });
  }
  impactedNodes.sort((a, b) => a.hop - b.hop || a.ci_code.localeCompare(b.ci_code));

  // BFS downward for Dependencies
  const downVisited = new Map([[rootId, 0]]);
  const downQueue = [{ id: rootId, hop: 0 }];
  while (downQueue.length > 0) {
    const { id, hop } = downQueue.shift();
    if (hop >= maxHops) continue;
    for (const edge of forwardAdj.get(id) || []) {
      if (!downVisited.has(edge.id)) {
        downVisited.set(edge.id, hop + 1);
        downQueue.push({ id: edge.id, hop: hop + 1 });
      }
    }
  }
  const dependencies = [];
  for (const [id, hop] of downVisited.entries()) {
    if (id === rootId) continue;
    const node = ciMap.get(id);
    if (node) dependencies.push({ ...node, hop });
  }
  dependencies.sort((a, b) => a.hop - b.hop);

  const impactedBusinessServices = impactedNodes.filter((n) => n.layer === 'business');

  return {
    rootCi,
    blastRadiusCount: impactedNodes.length,
    impactedBusinessServices,
    impactedNodes,
    impactedNodeIds: impactedNodes.map((n) => n.id),
    impactedEdgeIds: Array.from(impactedEdgeIds),
    dependencies,
  };
}

function computeMultiCiBlastRadius(ciIds, tenantId = 'default') {
  const impactedSet = new Set();
  const businessServices = new Map();
  for (const cid of ciIds || []) {
    const res = computeImpactAnalysis(cid, 5, tenantId);
    if (!res) continue;
    impactedSet.add(Number(cid));
    for (const n of res.impactedNodes) {
      impactedSet.add(Number(n.id));
      if (n.layer === 'business') businessServices.set(n.id, n);
    }
    if (res.rootCi.layer === 'business') {
      businessServices.set(res.rootCi.id, res.rootCi);
    }
  }
  return {
    blastRadiusCount: impactedSet.size,
    impactedCiIds: Array.from(impactedSet),
    impactedBusinessServices: Array.from(businessServices.values()),
  };
}

function buildClassesWithInheritance(tenantId = 'default') {
  const raw = queryAll('SELECT * FROM cmdb_classes WHERE tenant_id = ? ORDER BY path ASC', tenantId).map((c) => ({
    ...c,
    traits: parseJson(c.traits_json, []),
    schema: parseJson(c.schema_json, []),
  }));
  const byId = new Map(raw.map((c) => [Number(c.id), c]));
  return raw.map((c) => {
    const chain = [];
    let cur = c;
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parent_id ? byId.get(Number(cur.parent_id)) : null;
    }
    const mergedSchema = [];
    const seenKeys = new Set();
    for (const anc of chain) {
      for (const f of anc.schema || []) {
        if (!f?.key || seenKeys.has(f.key)) continue;
        seenKeys.add(f.key);
        mergedSchema.push({ ...f, inheritedFrom: anc.id === c.id ? null : anc.name });
      }
    }
    return { ...c, effectiveSchema: mergedSchema };
  });
}

function getFullTopology(tenantId = 'default') {
  const classes = buildClassesWithInheritance(tenantId);

  const cis = queryAll(
    `SELECT c.*, cls.code AS class_code, cls.name AS class_name, cls.icon AS class_icon,
            sg.name AS owner_group_name, u.full_name AS owner_user_name,
            (SELECT COUNT(*) FROM incidents i WHERE i.ci_id = c.id AND i.status NOT IN ('closed','cancelled','resolved')) AS active_incidents_count
     FROM cmdb_cis c
     LEFT JOIN cmdb_classes cls ON cls.id = c.class_id
     LEFT JOIN support_groups sg ON sg.id = c.owner_group_id
     LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE c.tenant_id = ?
     ORDER BY CASE c.layer WHEN 'business' THEN 1 WHEN 'application' THEN 2 WHEN 'middleware' THEN 3 ELSE 4 END, c.ci_code ASC`,
    tenantId
  ).map((c) => ({
    ...c,
    attributes: parseJson(c.attributes_json, {}),
  }));

  const relations = queryAll('SELECT * FROM cmdb_relations WHERE tenant_id = ? ORDER BY id ASC', tenantId);

  // Compute total closure pairs (up to 5 hops) for summary pill
  let closureCount = 0;
  for (const ci of cis) {
    const imp = computeImpactAnalysis(ci.id, 5, tenantId);
    closureCount += imp ? imp.blastRadiusCount : 0;
  }

  return {
    classes,
    cis,
    relations,
    stats: {
      ciCount: cis.length,
      relationCount: relations.length,
      closureCount,
    },
  };
}

module.exports = {
  wouldCreateCycle,
  computeImpactAnalysis,
  computeMultiCiBlastRadius,
  getFullTopology,
  buildClassesWithInheritance,
};
