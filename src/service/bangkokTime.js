// Dates at +07:00 (Asia/Bangkok, no DST), whatever the server's time zone.

// Today as "YYYY-MM-DD".
function bangkokToday() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = { bangkokToday };
