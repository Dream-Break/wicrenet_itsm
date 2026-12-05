/**
 * Incident Lifecycle Hooks (AI-Customizable Extension Module)
 *
 * Available hooks:
 * - beforeCreate(draft, ctx): mutate or validate draft before saving a new incident
 * - beforeTransition(incident, transition, ctx): validate/mutate status transitions
 * - afterResolve(incident, ctx): return extra metadata or side-effect hints after resolution
 */

function beforeCreate(draft, ctx) {
  // Example: automatically flag P1 major incidents in title if not already tagged
  if (draft.priority === 'P1' && draft.title && !draft.title.startsWith('[P1]')) {
    draft.is_major = draft.is_major ?? 1;
  }
  return { ok: true, draft };
}

function beforeTransition(incident, transition, ctx) {
  // Require pending_reason when entering pending
  if (transition.toStatus === 'pending' && !transition.pending_reason) {
    return { ok: false, error: '挂起事件必须选择挂起原因（Pending Reason）' };
  }
  // Require resolution_code and resolution_notes when resolving
  if (transition.toStatus === 'resolved') {
    if (!transition.resolution_code) {
      return { ok: false, error: '解决事件必须选择解决代码（Resolution Code）' };
    }
    if (!transition.resolution_notes || !String(transition.resolution_notes).trim()) {
      return { ok: false, error: '解决事件必须填写解决方案说明' };
    }
  }
  return { ok: true, transition };
}

function afterResolve(incident, ctx) {
  return { ok: true };
}

module.exports = {
  beforeCreate,
  beforeTransition,
  afterResolve,
};
