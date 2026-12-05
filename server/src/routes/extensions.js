const express = require('express');
const { loadExtensions } = require('../services/extensionLoader');

const router = express.Router();

router.get('/bundle', (req, res) => {
  const ext = loadExtensions();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    version: ext.version,
    gitCommit: ext.gitCommit,
    isSandbox: ext.isSandbox,
    theme: ext.theme,
    incidentSchema: ext.incidentSchema,
    requestSchema: ext.requestSchema,
    workflowRules: ext.workflowRules,
    portalLayout: ext.portalLayout,
    widgetsError: ext.widgetsError,
  });
});

router.get('/widgets.js', (req, res) => {
  const ext = loadExtensions();
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(ext.widgetsCode || 'window.__ITSM_WIDGETS__ = {};');
});

module.exports = router;
