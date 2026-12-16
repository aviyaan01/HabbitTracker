/**
 * scripts/purge-deleted-accounts.js
 * 
 * Scheduled Purge Job for Deactivated Accounts
 * Permanently erases accounts, profiles, backups, userData, mutual friend links,
 * and messages for all users whose 30-day recovery window has expired
 * (deletionScheduledAt <= now).
 * 
 * Usage:
 *   node scripts/purge-deleted-accounts.js --dry-run
 *   node scripts/purge-deleted-accounts.js
 *   npm run purge:deleted -- --dry-run
 *   npm run purge:deleted
 */

require('dotenv').config();
const dbAdapter = require('../src/database');
const { logger } = require('../src/logger');

async function runPurgeJob(options = {}) {
  const isDryRun = options.dryRun !== undefined
    ? Boolean(options.dryRun)
    : process.argv.slice(2).includes('--dry-run');

  logger.info('[Purge Job] Starting purge job for expired deleted accounts', { dryRun: isDryRun });

  await dbAdapter.init();

  const now = options.now || new Date();
  const result = await dbAdapter.purgeExpiredDeletedUsers({
    dryRun: isDryRun,
    now
  });

  const sessionResult = typeof dbAdapter.purgeExpiredSessions === 'function'
    ? await dbAdapter.purgeExpiredSessions({ dryRun: isDryRun, now })
    : { purgedSessionsCount: 0 };

  const evidenceResult = typeof dbAdapter.purgeExpiredMessageEvidence === "function"
    ? await dbAdapter.purgeExpiredMessageEvidence({ dryRun: isDryRun, now })
    : { purgedEvidenceCount: 0 };

  if (isDryRun) {
    logger.info(`[Purge Job (Dry-Run)] Identified ${result.purgedCount} expired user(s) and ${sessionResult.purgedSessionsCount} expired session(s) eligible for permanent deletion`, {
      purgedUsers: result.purgedUsers,
      purgedSessionsCount: sessionResult.purgedSessionsCount
    });
    console.log(`[Purge Job (Dry-Run)] ${result.purgedCount} expired account(s) would be permanently purged: ${result.purgedUsers.join(', ') || 'None'}`);
    console.log(`[Purge Job (Dry-Run)] ${sessionResult.purgedSessionsCount} expired/invalid session(s) would be deleted.`);
  } else {
    logger.info(`[Purge Job] Permanently purged ${result.purgedCount} expired user account(s) and ${sessionResult.purgedSessionsCount} expired session(s)`, {
      purgedUsers: result.purgedUsers,
      purgedSessionsCount: sessionResult.purgedSessionsCount
    });
    console.log(`[Purge Job] Successfully purged ${result.purgedCount} expired account(s): ${result.purgedUsers.join(', ') || 'None'}`);
    console.log(`[Purge Job] Successfully deleted ${sessionResult.purgedSessionsCount} expired/invalid session(s).`);
  }

  return { ...result, purgedSessionsCount: sessionResult.purgedSessionsCount, purgedEvidenceCount: evidenceResult.purgedEvidenceCount };
}

if (require.main === module) {
  runPurgeJob()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      logger.error('[Purge Job] Fatal error running purge job', { error: err.message });
      console.error('[Purge Job] Fatal error:', err);
      process.exit(1);
    });
}

module.exports = { runPurgeJob };
