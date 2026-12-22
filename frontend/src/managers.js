// Managers see every salesman's orders. They log in by tapping their name and entering
// their password: their name followed by 123 (e.g. anoop123), any capitals.
export const MANAGERS = ['anoop', 'ashish', 'shani', 'pranav', 'anuradha', 'aarti', 'neeraj'];
export const isManager = name => MANAGERS.includes((name || '').toLowerCase().trim());
// The dispatch team (and Neeraj) can switch an order to "Ready" from the main list
export const READY_USERS = ['anuradha', 'anoop', 'aarti', 'neeraj'];
// Only Neeraj gets the separate (orange) Ready switch
export const DISPATCH_READY_USERS = ['neeraj'];
export const canMarkDispatchReady = name => DISPATCH_READY_USERS.includes((name || '').toLowerCase().trim());
export const canMarkReady = name => READY_USERS.includes((name || '').toLowerCase().trim());
export const checkManagerPassword = (name, pass) =>
  (pass || '').trim().toLowerCase() === (name || '').toLowerCase().trim() + '123';
