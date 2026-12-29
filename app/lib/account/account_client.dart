import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:bylwapp/account/google_email.dart';

class AccountException implements Exception {
  AccountException(this.message, {this.statusCode, this.email});

  final String message;
  final int? statusCode;
  final String? email;
}

class AccountSession {
  const AccountSession({
    required this.token,
    required this.email,
    required this.displayName,
    required this.role,
    this.roles = const [],
  });

  final String token;
  final String email;
  final String displayName;
  final String role;
  final List<String> roles;

  bool hasRole(String value) => roles.contains(value) || role == value;
}

class GoogleAuthConfig {
  const GoogleAuthConfig({
    required this.enabled,
    required this.webClientId,
    required this.androidClientId,
    required this.iosClientId,
    required this.redirectUri,
  });

  final bool enabled;
  final String webClientId;
  final String androidClientId;
  final String iosClientId;
  final String redirectUri;
}

class AccountClient {
  AccountClient({required this.baseUrl, http.Client? httpClient})
    : _client = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _client;

  Future<AccountSession> register({
    required String email,
    required String password,
    required String role,
    required String displayName,
  }) {
    return _post('/api/v1/auth/register', {
      'email': email,
      'password': password,
      'role': role,
      'display_name': displayName,
    }, expectUser: true);
  }

  Future<GoogleAuthConfig> googleConfig() async {
    final http.Response response;
    try {
      response = await _client
          .get(_uri('/api/v1/auth/google/config'))
          .timeout(const Duration(seconds: 12));
    } catch (error) {
      throw AccountException(error.toString());
    }
    Map<String, dynamic> json = {};
    if (response.body.isNotEmpty) {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) json = decoded;
    }
    if (response.statusCode != 200) {
      throw AccountException(
        json['error']?.toString() ?? 'request failed',
        statusCode: response.statusCode,
      );
    }
    return GoogleAuthConfig(
      enabled: json['enabled'] == true,
      webClientId: json['google_web_client_id']?.toString() ?? '',
      androidClientId: json['google_android_client_id']?.toString() ?? '',
      iosClientId: json['google_ios_client_id']?.toString() ?? '',
      redirectUri: json['google_redirect_uri']?.toString() ?? '',
    );
  }

  Future<AccountSession> login({
    required String email,
    required String password,
  }) {
    final gmail = normalizeGoogleEmail(email);
    final body = <String, String>{
      'password': password,
      'audience': 'client',
    };
    if (gmail != null) {
      body['email'] = gmail;
    } else {
      body['username'] = loginAccountName(email);
    }
    return _post('/api/v1/auth/login', body, expectUser: false);
  }

  Future<AccountSession> loginWithGoogle({required String idToken}) {
    return _post('/api/v1/auth/google', {'id_token': idToken}, expectUser: false);
  }

  Future<AccountSession> finishGoogle({required String ticket}) {
    return _post('/api/v1/auth/google/finish', {'ticket': ticket}, expectUser: false);
  }

  Future<AccountSession> bindGoogle({
    required String username,
    required String password,
    String? idToken,
    String? ticket,
  }) {
    return _post('/api/v1/auth/google/bind', {
      'username': username,
      'password': password,
      'id_token': ?idToken,
      'ticket': ?ticket,
    }, expectUser: false);
  }

  /// Ends the session on the server. Signing out on the phone must not wait
  /// for it, so a failed request is ignored.
  Future<void> logout(String token) async {
    if (token.isEmpty) return;
    try {
      await _client
          .post(
            _uri('/api/v1/auth/logout'),
            headers: {'Authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 8));
    } catch (_) {}
  }

  Future<AccountSession> _post(
    String path,
    Map<String, String> body, {
    required bool expectUser,
  }) async {
    final http.Response response;
    try {
      response = await _client
          .post(
            _uri(path),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 12));
    } catch (error) {
      throw AccountException(error.toString());
    }
    Map<String, dynamic> json = {};
    if (response.body.isNotEmpty) {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) json = decoded;
    }
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw AccountException(
        json['error']?.toString() ?? 'request failed',
        statusCode: response.statusCode,
        email: json['email']?.toString(),
      );
    }
    final user = json['user'];
    final rawEmail = (json['email'] ?? (user is Map ? user['email'] : null))
        ?.toString();
    final username = json['username']?.toString();
    final email = (rawEmail != null && rawEmail.isNotEmpty)
        ? rawEmail
        : username;
    final name =
        (json['display_name'] ?? (user is Map ? user['display_name'] : null))
            ?.toString() ??
        '';
    final role = (json['role'] ?? (user is Map ? user['role'] : null))
        ?.toString();
    final rawRoles = json['roles'] ?? (user is Map ? user['roles'] : null);
    final roles = rawRoles is List
        ? [for (final item in rawRoles) item.toString()]
        : <String>[if (role != null && role.isNotEmpty) role];
    final token = json['token']?.toString() ?? '';
    final audience = json['audience']?.toString() ?? '';
    if (!expectUser &&
        (audience == 'console' ||
            (role != 'patient' && role != 'doctor' && role != 'caregiver'))) {
      throw AccountException('console sign-in is separate', statusCode: 403);
    }
    if (email == null || role == null || (!expectUser && token.isEmpty)) {
      throw AccountException('incomplete account response');
    }
    return AccountSession(
      token: token,
      email: email,
      displayName: name,
      role: role,
      roles: roles,
    );
  }

  Uri _uri(String path) {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    return Uri.parse('$root$path');
  }
}
