/**
 * Service Request Lifecycle Hooks (AI-Customizable Extension Module)
 */

function beforeCreate(draft, offering, ctx) {
  // Validate dynamic form required fields defined on the offering
  const fields = Array.isArray(offering?.form_schema) ? offering.form_schema : [];
  const formData = draft.form_data || {};
  for (const field of fields) {
    if (field.required) {
      const val = formData[field.key];
      if (val === undefined || val === null || String(val).trim() === '') {
        return { ok: false, error: `请填写必填项：${field.label}` };
      }
    }
  }
  return { ok: true, draft };
}

function beforeApprovalDecision(request, decision, ctx) {
  if (decision.action === 'reject' && (!decision.comment || !String(decision.comment).trim())) {
    return { ok: false, error: '驳回服务请求时必须填写驳回理由' };
  }
  return { ok: true, decision };
}

module.exports = {
  beforeCreate,
  beforeApprovalDecision,
};
