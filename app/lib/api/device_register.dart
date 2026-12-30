import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:bylwapp/api/device_pairing.dart';

/// Creates a collector, or renews the token of an existing one.
///
/// The device id alone is not a credential. A new id needs [userToken], the
/// signed-in account. An existing id needs its current [deviceToken] or the
/// account that owns it. A pairing code is the way in without an account.
Future<DevicePairing> registerDevice({
  required String baseUrl,
  required String deviceId,
  String name = 'bylwapp',
  String userToken = '',
  String deviceToken = '',
  http.Client? client,
}) async {
  final httpClient = client ?? http.Client();
  final root = baseUrl.endsWith('/')
      ? baseUrl.substring(0, baseUrl.length - 1)
      : baseUrl;
  try {
    final response = await httpClient
        .post(
          Uri.parse('$root/api/v1/devices/register'),
          headers: {
            'Content-Type': 'application/json',
            if (userToken.isNotEmpty) 'Authorization': 'Bearer $userToken',
          },
          body: jsonEncode({
            'device_id': deviceId,
            'name': name,
            if (deviceToken.isNotEmpty) 'device_token': deviceToken,
          }),
        )
        .timeout(const Duration(seconds: 8));
    final decoded = response.body.isEmpty ? null : jsonDecode(response.body);
    if (response.statusCode != 201 ||
        decoded is! Map ||
        decoded['token'] is! String ||
        decoded['device_id'] is! String) {
      final message = decoded is Map && decoded['error'] is String
          ? decoded['error'] as String
          : 'register failed';
      throw PairingException(message, statusCode: response.statusCode);
    }
    return DevicePairing(
      token: decoded['token'] as String,
      deviceId: decoded['device_id'] as String,
    );
  } finally {
    if (client == null) {
      httpClient.close();
    }
  }
}

/// Registers this phone. When the account has lost [deviceId], whoever removed
/// the phone meant it, so only a new sign-in may add it again, and then as a
/// new collector with an id from [freshId].
Future<DevicePairing> registerPhone({
  required String baseUrl,
  required String deviceId,
  required String userToken,
  required bool newSignIn,
  required String Function() freshId,
  http.Client? client,
}) async {
  Future<DevicePairing> register(String id) => registerDevice(
    baseUrl: baseUrl,
    deviceId: id,
    userToken: userToken,
    client: client,
  );
  try {
    return await register(deviceId);
  } on PairingException catch (error) {
    if (error.statusCode != 403 || userToken.isEmpty || !newSignIn) rethrow;
    return register(freshId());
  }
}

/// Device id that owns [token], or null when the server has no such route yet.
Future<String?> deviceForToken({
  required String baseUrl,
  required String token,
  http.Client? client,
}) async {
  if (token.isEmpty) return null;
  final httpClient = client ?? http.Client();
  final root = baseUrl.endsWith('/')
      ? baseUrl.substring(0, baseUrl.length - 1)
      : baseUrl;
  try {
    final response = await httpClient
        .get(
          Uri.parse('$root/api/v1/devices/me'),
          headers: {'Authorization': 'Bearer $token'},
        )
        .timeout(const Duration(seconds: 8));
    if (response.statusCode != 200) return null;
    final decoded = jsonDecode(response.body);
    if (decoded is Map && decoded['device_id'] is String) {
      final id = (decoded['device_id'] as String).trim();
      return id.isEmpty ? null : id;
    }
    return null;
  } catch (_) {
    return null;
  } finally {
    if (client == null) httpClient.close();
  }
}

/// Binds a collector to the signed-in patient. Failures stay with the caller
/// so BLE sync can continue when the account is absent.
Future<void> bindOwnedDevice({
  required String baseUrl,
  required String userToken,
  required String deviceId,
  String deviceToken = '',
  http.Client? client,
}) async {
  final httpClient = client ?? http.Client();
  final root = baseUrl.endsWith('/')
      ? baseUrl.substring(0, baseUrl.length - 1)
      : baseUrl;
  try {
    final response = await httpClient
        .post(
          Uri.parse(
            '$root/api/v1/patient/devices/${Uri.encodeComponent(deviceId)}/bind',
          ),
          headers: {
            'Authorization': 'Bearer $userToken',
            'Content-Type': 'application/json',
          },
          // Proof that this phone holds the collector it is about to bind.
          body: jsonEncode({
            if (deviceToken.isNotEmpty) 'device_token': deviceToken,
          }),
        )
        .timeout(const Duration(seconds: 8));
    if (response.statusCode != 200) {
      throw PairingException('bind failed', statusCode: response.statusCode);
    }
  } finally {
    if (client == null) httpClient.close();
  }
}
