import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/account/google_account.dart';
import 'package:bylwapp/account/google_email.dart';
import 'package:bylwapp/l10n/l10n.dart';

class AccountScreen extends StatefulWidget {
  const AccountScreen({
    super.key,
    required this.client,
    required this.store,
    this.onChanged,
    this.pickGoogleAccount = pickDeviceGoogleAccount,
  });

  final AccountClient client;
  final AccountStore store;
  final VoidCallback? onChanged;
  final GoogleAccountPicker pickGoogleAccount;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  final _email = TextEditingController();
  final _name = TextEditingController();
  final _password = TextEditingController();
  var _registering = true;
  var _role = 'patient';
  var _busy = false;
  String? _error;
  String? _google;
  GoogleAuthConfig? _googleConfig;

  @override
  void initState() {
    super.initState();
    _loadGoogle();
  }

  Future<void> _loadGoogle() async {
    try {
      final config = await widget.client.googleConfig();
      if (!mounted) return;
      final l = context.l10n;
      setState(() {
        _googleConfig = config;
        _google = config.enabled ? l.googleSignInOn : l.googleSignInOff;
      });
    } catch (_) {}
  }

  @override
  void dispose() {
    _email.dispose();
    _name.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l = context.l10n;
    final email = normalizeGoogleEmail(_email.text);
    if (_registering) {
      if (email == null) {
        setState(() => _error = l.accountEmailInvalid);
        return;
      }
      if (_password.text.length < 8) {
        setState(() => _error = l.accountPasswordShort);
        return;
      }
    } else if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = l.accountAuthFailed);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final session = _registering
          ? await widget.client.register(
              email: email!,
              password: _password.text,
              role: _role,
              displayName: _name.text,
            )
          : await widget.client.login(
              email: _email.text.trim(),
              password: _password.text,
            );
      await _accept(session);
    } on AccountException catch (error) {
      if (!mounted) return;
      setState(() => _error = _message(l, error));
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = l.accountNetwork);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept(AccountSession session) async {
    await widget.store.write(session);
    widget.onChanged?.call();
    if (mounted) Navigator.of(context).maybePop();
  }

  Future<void> _googleSignIn() async {
    final l = context.l10n;
    final config = _googleConfig;
    if (config == null || !config.enabled) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final picked = await widget.pickGoogleAccount(config);
      if (!mounted) return;
      if (picked == null) {
        setState(() => _error = l.accountGoogleFailed);
        return;
      }
      try {
        await _accept(await widget.client.loginWithGoogle(idToken: picked.idToken));
      } on AccountException catch (error) {
        if (error.statusCode != 404 || !mounted) {
          setState(() => _error = _message(l, error));
          return;
        }
        final bound = await _bindExisting(l, picked.idToken, picked.email);
        if (bound != null) await _accept(bound);
      }
    } catch (_) {
      if (mounted) setState(() => _error = l.accountGoogleFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<AccountSession?> _bindExisting(AppLocalizations l, String idToken, String email) async {
    final username = TextEditingController();
    final password = TextEditingController();
    final bound = await showDialog<AccountSession>(
      context: context,
      builder: (context) {
        String? dialogError;
        var busy = false;
        return StatefulBuilder(
          builder: (context, setLocal) {
            return AlertDialog(
              title: Text(l.accountGoogleBindTitle),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l.accountGoogleBindText),
                  const SizedBox(height: 8),
                  Text(email),
                  TextField(
                    controller: username,
                    decoration: InputDecoration(labelText: l.accountLoginIdentity),
                  ),
                  TextField(
                    controller: password,
                    obscureText: true,
                    decoration: InputDecoration(labelText: l.accountPassword),
                  ),
                  if (dialogError != null) Text(dialogError!),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: busy ? null : () => Navigator.pop(context),
                  child: Text(l.accountGoogleCancel),
                ),
                FilledButton(
                  onPressed: busy
                      ? null
                      : () async {
                          setLocal(() => busy = true);
                          try {
                            final session = await widget.client.bindGoogle(
                              username: username.text.trim(),
                              password: password.text,
                              idToken: idToken,
                            );
                            if (context.mounted) Navigator.pop(context, session);
                          } on AccountException catch (error) {
                            setLocal(() {
                              busy = false;
                              dialogError = _message(l, error);
                            });
                          }
                        },
                  child: Text(l.accountBind),
                ),
              ],
            );
          },
        );
      },
    );
    username.dispose();
    password.dispose();
    return bound;
  }

  String _message(AppLocalizations l, AccountException error) {
    switch (error.statusCode) {
      case 409:
        return l.accountEmailTaken;
      case 400:
        return l.accountRoleRejected;
      case 401:
        return l.accountAuthFailed;
      case 403:
        return l.accountNotConsole;
      default:
        return l.accountNetwork;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.accountTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l.accountNotConsole),
          const SizedBox(height: 12),
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: true, label: Text(l.accountRegister)),
              ButtonSegment(value: false, label: Text(l.accountLogin)),
            ],
            selected: {_registering},
            onSelectionChanged: (value) =>
                setState(() => _registering = value.first),
          ),
          const SizedBox(height: 16),
          Directionality(
            textDirection: TextDirection.ltr,
            child: TextField(
              key: const ValueKey('account-email'),
              controller: _email,
              keyboardType: _registering
                  ? TextInputType.emailAddress
                  : TextInputType.text,
              autocorrect: false,
              decoration: InputDecoration(
                labelText: _registering ? l.accountEmail : l.accountLoginIdentity,
                helperText: _registering ? null : l.accountLoginHint,
              ),
            ),
          ),
          if (_registering) ...[
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('account-name'),
              controller: _name,
              decoration: InputDecoration(labelText: l.accountName),
            ),
          ],
          const SizedBox(height: 12),
          TextField(
            key: const ValueKey('account-password'),
            controller: _password,
            obscureText: true,
            decoration: InputDecoration(labelText: l.accountPassword),
          ),
          if (_registering) ...[
            const SizedBox(height: 16),
            Text(l.accountRole),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(
                  value: 'patient',
                  label: Text(l.accountRolePatient),
                ),
                ButtonSegment(
                  value: 'doctor',
                  label: Text(l.accountRoleDoctor),
                ),
                ButtonSegment(
                  value: 'caregiver',
                  label: Text(l.accountRoleCaregiver),
                ),
              ],
              selected: {_role},
              onSelectionChanged: (value) =>
                  setState(() => _role = value.first),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, key: const ValueKey('account-error')),
          ],
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: Text(
              _registering ? l.accountSubmitRegister : l.accountSubmitLogin,
            ),
          ),
          if (!_registering && _googleConfig != null && _googleConfig!.enabled) ...[
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy ? null : _googleSignIn,
              child: Text(l.accountGoogle),
            ),
          ],
          if (_google != null)
            Text(_google!, key: const ValueKey('google-config')),
          TextButton(
            onPressed: () => setState(() => _registering = !_registering),
            child: Text(
              _registering ? l.accountSwitchToLogin : l.accountSwitchToRegister,
            ),
          ),
        ],
      ),
    );
  }
}
