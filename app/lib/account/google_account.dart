import 'dart:math';

import 'package:url_launcher/url_launcher.dart';

import 'package:bylwapp/account/account_client.dart';

const defaultGoogleRedirect = 'https://health.zzjteacher.com/google/callback';

/// Opens Google's own page. `prompt=select_account` shows the account chooser
/// when a Google session already exists, and the login page otherwise.
Uri googleAuthUri(GoogleAuthConfig config, String state) {
  final redirect = config.redirectUri.trim().isEmpty
      ? defaultGoogleRedirect
      : config.redirectUri.trim();
  return Uri.https('accounts.google.com', '/o/oauth2/v2/auth', {
    'client_id': config.webClientId,
    'redirect_uri': redirect,
    'response_type': 'code',
    'scope': 'openid email profile',
    'prompt': 'select_account',
    'state': state,
  });
}

String newGoogleState() {
  final bytes = List<int>.generate(16, (_) => Random.secure().nextInt(256));
  return bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}

Future<bool> openGoogleSignIn(GoogleAuthConfig config, String state) {
  return launchUrl(
    googleAuthUri(config, state),
    mode: LaunchMode.externalApplication,
  );
}
