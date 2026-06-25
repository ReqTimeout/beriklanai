// filepath: backend/shared/auth/index.js
// Shared auth middleware for new modules.
// Re-exports from existing scripts/middleware/auth-check.js for compatibility.
// Phase 1 of master.md rebuild.

const path = require('path');

const authCheck = require(path.resolve(
    __dirname, '..', '..', '..', 'scripts', 'middleware', 'auth-check'
));

// Re-export everything (findClientByAccessKey, createAccessToken, requireClientAuth, etc.)
module.exports = authCheck;
