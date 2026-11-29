import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:bylwapp/api/server_client.dart';

void main() {
  test('health check accepts a 200 response', () async {
    final client = ServerClient(
      baseUrl: 'http://example.test',
      httpClient: MockClient((request) async {
        expect(request.url.path, '/health');
        return http.Response('{"status":"ok"}', 200);
      }),
    );
    await client.checkHealth();
  });

  test('health check reports the status code of a failure', () async {
    final client = ServerClient(
      baseUrl: 'http://example.test/',
      httpClient: MockClient((request) async {
        expect(request.url.path, '/health');
        return http.Response('{"status":"degraded"}', 503);
      }),
    );
    await expectLater(
      client.checkHealth(),
      throwsA(
        isA<ServerException>().having((e) => e.statusCode, 'statusCode', 503),
      ),
    );
  });
}
