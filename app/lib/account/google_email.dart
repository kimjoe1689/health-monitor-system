final _googleEmail = RegExp(
  r'^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(gmail\.com|googlemail\.com)$',
);

/// Trims and lowercases a Gmail address. Returns null when it is not Gmail.
String? normalizeGoogleEmail(String raw) {
  final email = raw.trim().toLowerCase();
  if (email.isEmpty || email.contains('..') || !_googleEmail.hasMatch(email)) {
    return null;
  }
  return email;
}

const accountRoles = ['patient', 'doctor', 'caregiver'];

final _demoAccount = RegExp(r'^(doctor|patient|caregiver)[12]$');

/// Login name for an account that may be typed as "Patient 1".
String loginAccountName(String raw) {
  final compact = raw.trim().replaceAll(RegExp(r'\s+'), '').toLowerCase();
  if (_demoAccount.hasMatch(compact)) return compact;
  return raw.trim();
}
