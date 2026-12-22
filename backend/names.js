// Other spellings of a salesperson's name seen on orders, keyed by their login name.
// Used so those orders show in their list and their notifications reach them.
const NAME_ALIASES = { asha: ['aasha'], aarti: ['arti'], anoop: ['anoo'] };

// Login name (lowercase) for any spelling: 'AASHA' -> 'asha'
function loginName(name) {
  const n = String(name || '').trim().toLowerCase();
  for (const [login, others] of Object.entries(NAME_ALIASES)) if (others.includes(n)) return login;
  return n;
}

// Every spelling (lowercase) that belongs to a login: 'Asha' -> ['asha', 'aasha']
function allSpellings(name) {
  const login = loginName(name);
  return [login, ...(NAME_ALIASES[login] || [])];
}

module.exports = { NAME_ALIASES, loginName, allSpellings };
