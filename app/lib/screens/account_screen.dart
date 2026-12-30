import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/account/google_account.dart';
import 'package:bylwapp/l10n/l10n.dart';

class AccountScreen extends StatefulWidget {
  const AccountScreen({
    super.key,
    required this.client,
    required this.store,
    this.onChanged,
    this.openBrowser = openInBrowser,
    this.links,
  });

  final AccountClient client;
  final AccountStore store;
  final VoidCallback? onChanged;
  final Future<bool> Function(Uri) openBrowser;

  /// Links that open the app. Only tests replace them.
  final Stream<Uri>? links;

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
  StreamSubscription<Uri>? _googleLinks;

  @override
  void initState() {
    super.initState();
    _loadGoogle();
    _listenForGoogle();
  }

  Future<void> _loadGoogle() async {
    try {
      final config = await widget.client.googleConfig();
      if (!mounted) return;
      final l = context.l10n;
      setState(() {
        _googleConfig = config;
        _google = config.available ? l.googleSignInOn : l.googleSignInOff;
      });
    } catch (_) {}
  }

  Future<void> _listenForGoogle() async {
    if (widget.links case final links?) {
      _googleLinks = links.listen(_onGoogleLink);
      return;
    }
    try {
      final links = AppLinks();
      _googleLinks = links.uriLinkStream.listen(_onGoogleLink, onError: (_) {});
      final initial = await links.getInitialLink();
      if (initial != null) await _onGoogleLink(initial);
    } catch (_) {}
  }

  Future<void> _onGoogleLink(Uri uri) async {
    if (uri.scheme != 'bylwapp' || uri.host != 'auth') return;
    final ticket = uri.queryParameters['ticket'] ?? '';
    // Nobody can sign this phone in to their own account by sending it a link.
    final attempt = await GoogleAttempt.take(uri.queryParameters['state']);
    if (!mounted || attempt == null || ticket.isEmpty) return;
    final l = context.l10n;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final session = await _finishGoogle(l, ticket, attempt);
      if (session != null) await _accept(session);
    } on AccountException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.statusCode == 409
            ? l.accountEmailTaken
            : l.accountGoogleFailed;
      });
    } catch (_) {
      if (mounted) setState(() => _error = l.accountGoogleFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<AccountSession?> _finishGoogle(
    AppLocalizations l,
    String ticket,
    GoogleAttempt attempt,
  ) async {
    try {
      return await widget.client.finishGoogle(
        ticket: ticket,
        verifier: attempt.verifier,
      );
    } on AccountException catch (error) {
      if (error.statusCode != 404 || !mounted) rethrow;
      final role = attempt.registerRole;
      if (role != null && !error.accountExists) {
        return widget.client.register(
          ticket: ticket,
          verifier: attempt.verifier,
          role: role,
          displayName: attempt.name,
        );
      }
      final bound = await _bindExisting(
        l,
        email: error.email ?? '',
        known: error.accountExists,
        ticket: ticket,
        verifier: attempt.verifier,
      );
      if (bound == null && !error.accountExists && mounted) {
        setState(() => _error = l.accountGoogleNew);
      }
      return bound;
    }
  }

  @override
  void dispose() {
    _googleLinks?.cancel();
    _email.dispose();
    _name.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_registering) return _googleSignIn();
    final l = context.l10n;
    if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = l.accountAuthFailed);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _accept(
        await widget.client.login(
          email: _email.text.trim(),
          password: _password.text,
        ),
      );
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
    if (config == null || !config.available) {
      setState(() => _error = l.googleSignInOff);
      return;
    }
    setState(() => _error = null);
    final attempt = GoogleAttempt(
      registerRole: _registering ? _role : null,
      name: _name.text.trim(),
    );
    await attempt.save();
    final opened = await widget.openBrowser(
      attempt.startUri(widget.client.baseUrl, config),
    );
    if (!mounted) return;
    if (!opened) setState(() => _error = l.accountGoogleFailed);
  }

  Future<AccountSession?> _bindExisting(
    AppLocalizations l, {
    required String email,
    required bool known,
    required String ticket,
    required String verifier,
  }) async {
    // Not disposed here: the dialog still draws them while it closes.
    final username = TextEditingController(text: known ? email : '');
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
                    decoration: InputDecoration(
                      labelText: l.accountLoginIdentity,
                    ),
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
                              ticket: ticket,
                              verifier: verifier,
                            );
                            if (context.mounted) {
                              Navigator.pop(context, session);
                            }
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
          if (_registering) ...[
            Text(l.accountRegisterHint),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('account-name'),
              controller: _name,
              decoration: InputDecoration(labelText: l.accountName),
            ),
          ] else ...[
            Directionality(
              textDirection: TextDirection.ltr,
              child: TextField(
                key: const ValueKey('account-email'),
                controller: _email,
                autocorrect: false,
                decoration: InputDecoration(
                  labelText: l.accountLoginIdentity,
                  helperText: l.accountLoginHint,
                ),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('account-password'),
              controller: _password,
              obscureText: true,
              decoration: InputDecoration(labelText: l.accountPassword),
            ),
          ],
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
              _registering ? l.accountGoogleRegister : l.accountSubmitLogin,
            ),
          ),
          if (!_registering && (_googleConfig?.available ?? false)) ...[
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy ? null : _googleSignIn,
              child: Text(l.accountGoogle),
            ),
          ],
          if (_google != null)
            Text(_google!, key: const ValueKey('google-config')),
          TextButton(
            onPressed: () => setState(() {
              _registering = !_registering;
              _error = null;
            }),
            child: Text(
              _registering ? l.accountSwitchToLogin : l.accountSwitchToRegister,
            ),
          ),
        ],
      ),
    );
  }
}
