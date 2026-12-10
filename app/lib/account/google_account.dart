import 'package:google_sign_in/google_sign_in.dart';

import 'package:bylwapp/account/account_client.dart';

/// The Google account already signed in on this phone, plus its ID token.
typedef GoogleAccount = ({String email, String idToken});

typedef GoogleAccountPicker = Future<GoogleAccount?> Function(GoogleAuthConfig config);

Future<GoogleAccount?> pickDeviceGoogleAccount(GoogleAuthConfig config) async {
  final signIn = GoogleSignIn(
    scopes: const ['email'],
    serverClientId: config.webClientId.isEmpty ? null : config.webClientId,
  );
  final account = await signIn.signIn();
  if (account == null) return null;
  final auth = await account.authentication;
  final token = auth.idToken;
  if (token == null || token.isEmpty) return null;
  return (email: account.email, idToken: token);
}
