const environment = (process.env.NODE_ENV || 'development').toLowerCase() === 'production'
  ? 'production'
  : 'development';

function getSpreadsheetId() {
  const environmentKey = environment === 'production'
    ? 'SPREADSHEET_ID_PRODUCTION'
    : 'SPREADSHEET_ID_DEVELOPMENT';
  return process.env[environmentKey] || (environment === 'development' ? process.env.SPREADSHEET_ID : '');
}

function getDataStore() {
  const configured = String(process.env.DATA_STORE || '').trim().toLowerCase();
  if (configured === 'mongodb' || configured === 'mongo') return 'mongodb';
  if (configured === 'google-sheets' || configured === 'sheets') return 'google-sheets';
  // Production uses MongoDB unless an explicit Google Sheets rollback is configured.
  return environment === 'production' ? 'mongodb' : 'google-sheets';
}

module.exports = { environment, getSpreadsheetId, getDataStore };