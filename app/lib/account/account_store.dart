import 'package:shared_preferences/shared_preferences.dart';

import 'package:bylwapp/account/account_client.dart';

abstract class AccountStore {
  Future<AccountSession?> read();

  Future<void> write(AccountSession session);

  Future<void> clear();
}

class MemoryAccountStore implements AccountStore {
  AccountSession? session;

  @override
  Future<void> clear() async {
    session = null;
  }

  @override
  Future<AccountSession?> read() async => session;

  @override
  Future<void> write(AccountSession value) async {
    session = value;
  }
}

class PrefsAccountStore implements AccountStore {
  static const _token = 'account_token';
  static const _email = 'account_email';
  static const _name = 'account_name';
  static const _role = 'account_role';
  static const _roles = 'account_roles';

  @override
  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_token);
    await prefs.remove(_email);
    await prefs.remove(_name);
    await prefs.remove(_role);
    await prefs.remove(_roles);
  }

  @override
  Future<AccountSession?> read() async {
    final prefs = await SharedPreferences.getInstance();
    final email = prefs.getString(_email) ?? '';
    final role = prefs.getString(_role) ?? '';
    if (email.isEmpty || role.isEmpty) return null;
    final stored = prefs.getString(_roles) ?? '';
    return AccountSession(
      token: prefs.getString(_token) ?? '',
      email: email,
      displayName: prefs.getString(_name) ?? '',
      role: role,
      roles: stored.isEmpty
          ? [role]
          : stored.split(',').where((item) => item.isNotEmpty).toList(),
    );
  }

  @override
  Future<void> write(AccountSession session) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_token, session.token);
    await prefs.setString(_email, session.email);
    await prefs.setString(_name, session.displayName);
    await prefs.setString(_role, session.role);
    await prefs.setString(
      _roles,
      (session.roles.isEmpty ? [session.role] : session.roles).join(','),
    );
  }
}
