const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email)) throw new Error('Enter a valid email address.');
  return email;
}

export function normalizeProfileInput(input) {
  const fullName = typeof input?.fullName === 'string' ? input.fullName.trim() : '';

  if (!fullName || fullName.length > 80) {
    throw new Error('Enter a full name of no more than 80 characters.');
  }
  return { full_name: fullName };
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    throw new Error('Password must include at least one letter and one number.');
  }
}
