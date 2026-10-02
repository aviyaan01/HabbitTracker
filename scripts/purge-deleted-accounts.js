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

  const result = await dbAdapter.purgeExpiredDeletedUsers({
    dryRun: isDryRun,
    now: options.now || new Date()
  });

  if (isDryRun) {
    logger.info(`[Purge Job (Dry-Run)] Identified ${result.purgedCount} expired user(s) eligible for permanent deletion`, {
      purgedUsers: result.purgedUsers
    });
    console.log(`[Purge Job (Dry-Run)] ${result.purgedCount} expired account(s) would be permanently purged: ${result.purgedUsers.join(', ') || 'None'}`);
  } else {
    logger.info(`[Purge Job] Permanently purged ${result.purgedCount} expired user account(s)`, {
      purgedUsers: result.purgedUsers
    });
    console.log(`[Purge Job] Successfully purged ${result.purgedCount} expired account(s): ${result.purgedUsers.join(', ') || 'None'}`);
  }

  return result;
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
