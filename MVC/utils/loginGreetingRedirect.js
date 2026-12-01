'use strict';

const LOGIN_GREETING_QUERY_KEY = 'loginGreeting';
const LOGIN_GREETING_QUERY_VALUE = 'login';
const LOGIN_GREETING_PENDING_COOKIE = 'login_greeting_pending';

function appendLoginGreetingPendingQuery(redirectUrl) {
  const base = String(redirectUrl || '/dashboard').trim() || '/dashboard';
  const pattern = new RegExp(`[?&]${LOGIN_GREETING_QUERY_KEY}=${LOGIN_GREETING_QUERY_VALUE}(?:&|$)`, 'i');
  if (pattern.test(base)) return base;
  const hashIdx = base.indexOf('#');
  const hash = hashIdx >= 0 ? base.slice(hashIdx) : '';
  const pathQuery = hashIdx >= 0 ? base.slice(0, hashIdx) : base;
  const joiner = pathQuery.includes('?') ? '&' : '?';
  return `${pathQuery}${joiner}${LOGIN_GREETING_QUERY_KEY}=${LOGIN_GREETING_QUERY_VALUE}${hash}`;
}

module.exports = {
  LOGIN_GREETING_QUERY_KEY,
  LOGIN_GREETING_QUERY_VALUE,
  LOGIN_GREETING_PENDING_COOKIE,
  appendLoginGreetingPendingQuery
};