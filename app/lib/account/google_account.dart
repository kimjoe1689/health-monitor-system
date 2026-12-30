import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:bylwapp/account/account_client.dart';

/// One Google sign-in that this phone started. The server learns only the hash
/// of [verifier], so a link that another app catches is of no use to it.
class GoogleAttempt {
  GoogleAttempt({this.registerRole, this.name = ''})
    : state = _random(16),
      verifier = _random(32),
      startedAt = DateTime.now();

  GoogleAttempt._(
    this.state,
    this.verifier,
    this.registerRole,
    this.name,
    this.startedAt,
  );

  final String state;
  final String verifier;

  /// Set when the person chose to create an account.
  final String? registerRole;
  final String name;
  final DateTime startedAt;

  static const _key = 'google_attempt';
  static const _lifetime = Duration(minutes: 10);

  static String _random(int length) {
    final random = Random.secure();
    return [
      for (var i = 0; i < length; i++)
        random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ].join();
  }

  /// Opens the server's start page, which sends the browser on to Google.
  Uri startUri(String baseUrl, GoogleAuthConfig config) =>
      Uri.parse(baseUrl).replace(
        path: config.startPath,
        queryParameters: {
          'challenge': sha256.convert(utf8.encode(verifier)).toString(),
          'state': state,
        },
      );

  /// Android may end the app while the browser is open, so the attempt is stored.
  Future<void> save() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _key,
      jsonEncode([
        state,
        verifier,
        registerRole,
        name,
        startedAt.millisecondsSinceEpoch,
      ]),
    );
  }

  /// The stored attempt that [state] belongs to, once. Null for a link that
  /// this phone did not ask for.
  static Future<GoogleAttempt?> take(String? state) async {
    final prefs = await SharedPreferences.getInstance();
    final stored = prefs.getString(_key);
    if (stored == null) return null;
    final values = jsonDecode(stored) as List<dynamic>;
    final attempt = GoogleAttempt._(
      values[0] as String,
      values[1] as String,
      values[2] as String?,
      values[3] as String,
      DateTime.fromMillisecondsSinceEpoch(values[4] as int),
    );
    if (attempt.state != state) return null;
    await prefs.remove(_key);
    final age = DateTime.now().difference(attempt.startedAt);
    return age.isNegative || age > _lifetime ? null : attempt;
  }
}

Future<bool> openInBrowser(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);
