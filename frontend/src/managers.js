// Managers see every salesman's orders. They log in by tapping their name and entering
// their password: their name followed by 123 (e.g. anoop123), any capitals.
export const MANAGERS = ['anoop', 'ashish', 'shani', 'pranav'];
export const isManager = name => MANAGERS.includes((name || '').toLowerCase().trim());
export const checkManagerPassword = (name, pass) =>
  (pass || '').trim().toLowerCase() === (name || '').toLowerCase().trim() + '123';
