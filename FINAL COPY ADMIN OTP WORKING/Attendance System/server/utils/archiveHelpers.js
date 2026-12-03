/**
 * server/utils/archiveHelpers.js
 * Shared helpers for soft-delete / archive and restore operations.
 */

function getArchivedByLabel(req) {
  if (!req || !req.user) return 'System Administrator';
  return req.user.full_name || req.user.username || req.user.email || 'System Administrator';
}

function buildArchivePatch(archivedBy) {
  return {
    is_archived: true,
    archived_at: new Date().toISOString(),
    archived_by: archivedBy || 'System Administrator',
  };
}

function buildRestorePatch() {
  return {
    is_archived: false,
    archived_at: null,
    archived_by: null,
  };
}

function isArchivedRow(row) {
  return Boolean(row && row.is_archived === true);
}

function excludeArchived(rows) {
  return (rows || []).filter((row) => !isArchivedRow(row));
}

function mapArchiveSchemaError(err) {
  const msg = String((err && err.message) || '');
  if (/(is_archived|archived_at|archived_by)/i.test(msg) && /(column|schema cache|does not exist)/i.test(msg)) {
    const mapped = new Error(
      'Archive database columns are missing. Please run the migration supabase/migrations/20261202000000_add_archive_columns.sql in Supabase SQL Editor.'
    );
    mapped.status = 500;
    return mapped;
  }
  return err;
}

module.exports = {
  getArchivedByLabel,
  buildArchivePatch,
  buildRestorePatch,
  isArchivedRow,
  excludeArchived,
  mapArchiveSchemaError,
};
