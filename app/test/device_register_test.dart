import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/api/device_register.dart';

void main() {
  test('register stores the issued device token', () async {
    final result = await registerDevice(
      baseUrl: 'https://bylw-api.zzjteacher.com/',
      deviceId: 'phone-abc',
      client: MockClient((request) async {
        expect(
          request.url,
          Uri.parse('https://bylw-api.zzjteacher.com/api/v1/devices/register'),
        );
        expect(jsonDecode(request.body), {
          'device_id': 'phone-abc',
          'name': 'bylwapp',
        });
        return http.Response(
          jsonEncode({'token': 'issued-token', 'device_id': 'phone-abc'}),
          201,
        );
      }),
    );
    expect(result.token, 'issued-token');
    expect(result.deviceId, 'phone-abc');
  });

  test('renewal proves the account and the collector, not just the id', () async {
    await registerDevice(
      baseUrl: 'https://bylw-api.zzjteacher.com',
      deviceId: 'phone-abc',
      userToken: 'user-session',
      deviceToken: 'old-token',
      client: MockClient((request) async {
        expect(request.headers['authorization'], 'Bearer user-session');
        expect(jsonDecode(request.body)['device_token'], 'old-token');
        expect(request.url.query, isEmpty);
        return http.Response(
          jsonEncode({'token': 'next', 'device_id': 'phone-abc'}),
          201,
        );
      }),
    );
  });

  test('bind sends the collector token in the body', () async {
    await bindOwnedDevice(
      baseUrl: 'https://bylw-api.zzjteacher.com',
      userToken: 'user-session',
      deviceId: 'phone-abc',
      deviceToken: 'held',
      client: MockClient((request) async {
        expect(request.headers['authorization'], 'Bearer user-session');
        expect(jsonDecode(request.body), {'device_token': 'held'});
        return http.Response('{"status":"bound"}', 200);
      }),
    );
  });

  test('sign-out ends the server session and never throws', () async {
    String? seen;
    await AccountClient(
      baseUrl: 'https://bylw-api.zzjteacher.com',
      httpClient: MockClient((request) async {
        seen = '${request.method} ${request.url.path} ${request.headers['authorization']}';
        return http.Response('', 500);
      }),
    ).logout('user-session');
    expect(seen, 'POST /api/v1/auth/logout Bearer user-session');
  });
}
