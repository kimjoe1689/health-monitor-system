import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';

const licenseByteLimit = 2 * 1024 * 1024;
const licenseMimes = {
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
};

class LicenseFile {
  const LicenseFile({
    required this.name,
    required this.mime,
    required this.bytes,
  });

  final String name;
  final String mime;
  final List<int> bytes;

  String get base64Data => base64Encode(bytes);
}

String? licenseProblem(LicenseFile file) {
  if (!licenseMimes.contains(file.mime)) return 'mime';
  if (file.bytes.isEmpty || file.bytes.length > licenseByteLimit) return 'size';
  return null;
}

class DoctorCard {
  const DoctorCard({
    required this.userId,
    required this.name,
    required this.specialty,
    required this.hospital,
    required this.years,
    required this.bio,
    required this.status,
    this.reviewNote = '',
    this.email = '',
  });

  final int userId;
  final String name;
  final String specialty;
  final String hospital;
  final int years;
  final String bio;
  final String status;
  final String reviewNote;
  final String email;

  factory DoctorCard.fromJson(Map<String, dynamic> json) {
    return DoctorCard(
      userId: (json['user_id'] as num?)?.toInt() ?? 0,
      name: json['display_name']?.toString() ?? '',
      specialty: json['specialty']?.toString() ?? '',
      hospital: json['hospital']?.toString() ?? '',
      years: (json['years_experience'] as num?)?.toInt() ?? 0,
      bio: json['bio']?.toString() ?? '',
      status: json['verification_status']?.toString() ?? 'unverified',
      reviewNote: json['review_note']?.toString() ?? '',
      email: json['email']?.toString() ?? '',
    );
  }
}

class RxItem {
  const RxItem({
    required this.id,
    required this.medication,
    required this.dosage,
    required this.frequency,
    required this.days,
    required this.instructions,
    required this.doctorName,
    required this.specialty,
  });

  final int id;
  final String medication;
  final String dosage;
  final String frequency;
  final int days;
  final String instructions;
  final String doctorName;
  final String specialty;

  factory RxItem.fromJson(Map<String, dynamic> json) {
    return RxItem(
      id: (json['id'] as num?)?.toInt() ?? 0,
      medication: json['medication_name']?.toString() ?? '',
      dosage: json['dosage']?.toString() ?? '',
      frequency: json['frequency']?.toString() ?? '',
      days: (json['duration_days'] as num?)?.toInt() ?? 0,
      instructions: json['instructions']?.toString() ?? '',
      doctorName: json['doctor_name']?.toString() ?? '',
      specialty: json['specialty']?.toString() ?? '',
    );
  }
}

/// How the server judged one reading. The app shows it and holds no limits of
/// its own. See docs/health-rules.md.
class ReadingAssessment {
  const ReadingAssessment({
    required this.status,
    this.color = '',
    this.icon = '',
    this.reason = '',
    this.unit = '',
    this.referenceRange = '',
    this.ruleVersion = '',
  });

  final String status;
  final String color;
  final String icon;
  final String reason;
  final String unit;
  final String referenceRange;
  final String ruleVersion;

  static ReadingAssessment? fromJson(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    String text(String key) => json[key]?.toString() ?? '';
    return ReadingAssessment(
      status: text('status'),
      color: text('color'),
      icon: text('icon'),
      reason: text('reason'),
      unit: text('unit'),
      referenceRange: text('reference_range'),
      ruleVersion: text('rule_version'),
    );
  }
}

class VitalPoint {
  const VitalPoint({
    required this.deviceId,
    required this.eventId,
    required this.type,
    required this.at,
    required this.values,
    required this.outOfRange,
    this.outOfDate = false,
    this.assessment,
  });

  final String deviceId;
  final String eventId;
  final String type;
  final String at;
  final Map<String, dynamic> values;
  final bool outOfRange;
  final bool outOfDate;

  /// Null when an older server sent only [outOfRange], or when the type has
  /// no reference range.
  final ReadingAssessment? assessment;

  factory VitalPoint.fromJson(Map<String, dynamic> json) {
    final values = json['values'];
    return VitalPoint(
      deviceId: json['device_id']?.toString() ?? '',
      eventId: json['event_id']?.toString() ?? '',
      type: json['measurement_type']?.toString() ?? '',
      at: json['server_received_at']?.toString() ?? '',
      values: values is Map<String, dynamic> ? values : const {},
      outOfRange: json['out_of_range'] == true,
      outOfDate: json['out_of_date'] == true,
      assessment: ReadingAssessment.fromJson(json['assessment']),
    );
  }
}

class LinkedPerson {
  const LinkedPerson({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
  });

  final int id;
  final String email;
  final String name;
  final String role;

  factory LinkedPerson.fromJson(Map<String, dynamic> json) {
    return LinkedPerson(
      id: (json['id'] as num?)?.toInt() ?? 0,
      email: json['email']?.toString() ?? '',
      name: json['display_name']?.toString() ?? '',
      role: json['role']?.toString() ?? '',
    );
  }
}

class IntakeMark {
  const IntakeMark({
    required this.id,
    required this.prescriptionId,
    required this.scheduled,
    required this.status,
  });

  final int id;
  final int prescriptionId;
  final String scheduled;
  final String status;

  DateTime? get at => DateTime.tryParse(scheduled)?.toLocal();

  factory IntakeMark.fromJson(Map<String, dynamic> json) {
    return IntakeMark(
      id: (json['id'] as num?)?.toInt() ?? 0,
      prescriptionId: (json['prescription_id'] as num?)?.toInt() ?? 0,
      scheduled: json['scheduled_time']?.toString() ?? '',
      status: json['status']?.toString() ?? '',
    );
  }
}

class RxBundle {
  const RxBundle({required this.items, required this.intakes});

  final List<RxItem> items;
  final List<IntakeMark> intakes;

  factory RxBundle.fromJson(Map<String, dynamic> json) {
    final rows = (json['prescriptions'] as List?) ?? const [];
    final marks = (json['intakes'] as List?) ?? const [];
    return RxBundle(
      items: [
        for (final row in rows) RxItem.fromJson(row as Map<String, dynamic>),
      ],
      intakes: [
        for (final row in marks)
          IntakeMark.fromJson(row as Map<String, dynamic>),
      ],
    );
  }

  /// The newest dose marked as taken. The server lists doses by time.
  IntakeMark? lastTaken(int prescriptionId) => intakes
      .where((i) => i.prescriptionId == prescriptionId && i.status == 'taken')
      .lastOrNull;
}

class ClinicalException implements Exception {
  ClinicalException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;
}

class ClinicalClient {
  ClinicalClient({
    required this.baseUrl,
    required this.token,
    http.Client? httpClient,
  }) : _client = httpClient ?? http.Client();

  final String baseUrl;
  final String token;
  final http.Client _client;

  Future<List<DoctorCard>> approvedDoctors({String query = ''}) async {
    final json = await _send(
      'GET',
      '/api/v1/doctors?q=${Uri.encodeQueryComponent(query)}',
    );
    final rows = (json['doctors'] as List?) ?? const [];
    return [
      for (final row in rows) DoctorCard.fromJson(row as Map<String, dynamic>),
    ];
  }

  Future<DoctorCard> selectDoctor(int id) async {
    final json = await _send('POST', '/api/v1/patient/select-doctor', {
      'doctor_user_id': id,
    });
    return DoctorCard.fromJson(json['doctor'] as Map<String, dynamic>);
  }

  Future<DoctorCard?> myDoctor() async {
    final json = await _send('GET', '/api/v1/patient/doctor');
    final doctor = json['doctor'];
    if (doctor is! Map<String, dynamic>) return null;
    return DoctorCard.fromJson(doctor);
  }

  Future<List<RxItem>> myPrescriptions() async {
    final json = await _send('GET', '/api/v1/patient/prescriptions');
    final rows = (json['prescriptions'] as List?) ?? const [];
    return [
      for (final row in rows) RxItem.fromJson(row as Map<String, dynamic>),
    ];
  }

  Future<DoctorCard> saveProfile({
    required String specialty,
    required String hospital,
    required int years,
    required String bio,
  }) async {
    final json = await _send('PUT', '/api/v1/doctor/profile', {
      'specialty': specialty,
      'hospital': hospital,
      'years_experience': years,
      'bio': bio,
    });
    return DoctorCard.fromJson(json['profile'] as Map<String, dynamic>);
  }

  Future<List<DoctorCard>> myPatients() async {
    final json = await _send('GET', '/api/v1/doctor/patients');
    final rows = (json['patients'] as List?) ?? const [];
    return [
      for (final row in rows)
        DoctorCard(
          userId: (row['id'] as num?)?.toInt() ?? 0,
          name: row['display_name']?.toString() ?? '',
          specialty: '',
          hospital: '',
          years: 0,
          bio: '',
          status: row['status']?.toString() ?? '',
          email: row['email']?.toString() ?? '',
        ),
    ];
  }

  Future<DoctorCard> myProfile() async {
    final json = await _send('GET', '/api/v1/doctor/profile');
    return DoctorCard.fromJson(
      (json['profile'] as Map<String, dynamic>?) ?? {},
    );
  }

  Future<DoctorCard> uploadLicense({
    required String number,
    required LicenseFile file,
  }) async {
    final problem = licenseProblem(file);
    if (problem != null) {
      throw ClinicalException(problem, statusCode: 400);
    }
    final json = await _send('POST', '/api/v1/doctor/credentials', {
      'license_number': number,
      'license_file_name': file.name,
      'license_mime_type': file.mime,
      'license_data_base64': file.base64Data,
    });
    return DoctorCard.fromJson(json['profile'] as Map<String, dynamic>);
  }

  Future<void> prescribe({
    required int patientId,
    required String medication,
    required String dosage,
    required String frequency,
    required int days,
    String instructions = '',
    String referenceEventId = '',
    String referenceNote = '',
  }) async {
    await _send('POST', '/api/v1/doctor/prescriptions', {
      'patient_user_id': patientId,
      'medication_name': medication,
      'dosage': dosage,
      'frequency': frequency,
      'duration_days': days,
      'instructions': instructions,
      'reference_event_id': referenceEventId,
      'reference_note': referenceNote,
    });
  }

  Future<List<VitalPoint>> patientMetrics(int patientId) async {
    final json = await _send(
      'GET',
      '/api/v1/doctor/patients/$patientId/metrics?limit=50',
    );
    final rows = (json['metrics'] as List?) ?? const [];
    return [
      for (final row in rows) VitalPoint.fromJson(row as Map<String, dynamic>),
    ];
  }

  /// The last 24 hours, not "today": a day that starts at midnight UTC starts
  /// at 08:00 in Manila, and the morning dose would be forgotten then.
  String _dayAgo() =>
      utcMinute(DateTime.now().subtract(const Duration(hours: 24)));

  Future<RxBundle> myPrescriptionBundle() async {
    final json = await _send(
      'GET',
      '/api/v1/patient/prescriptions?since=${_dayAgo()}',
    );
    return RxBundle.fromJson(json);
  }

  Future<List<LinkedPerson>> myCaregivers() async {
    final json = await _send('GET', '/api/v1/patient/caregivers');
    return _people(json['caregivers']);
  }

  Future<LinkedPerson> bindCaregiver(String email) async {
    final json = await _send('POST', '/api/v1/patient/caregivers', {
      'email': email,
    });
    return LinkedPerson.fromJson(json['caregiver'] as Map<String, dynamic>);
  }

  Future<void> unbindCaregiver(int id) async {
    await _send('DELETE', '/api/v1/patient/caregivers/$id');
  }

  Future<List<LinkedPerson>> caregiverPatients() async {
    final json = await _send('GET', '/api/v1/caregiver/patients');
    return _people(json['patients']);
  }

  Future<RxBundle> caregiverPrescriptions(int patientId) async {
    final json = await _send(
      'GET',
      '/api/v1/caregiver/prescriptions?patient_user_id=$patientId&since=${_dayAgo()}',
    );
    return RxBundle.fromJson(json);
  }

  Future<IntakeMark> markIntake(
    int prescriptionId, {
    required String scheduled,
    String status = 'taken',
    String note = '',
  }) async {
    final json = await _send(
      'POST',
      '/api/v1/prescriptions/$prescriptionId/intake',
      {'scheduled_time': scheduled, 'status': status, 'note': note},
    );
    return IntakeMark.fromJson(json['intake'] as Map<String, dynamic>);
  }

  Future<void> bindDevice(String deviceId) async {
    await _send(
      'POST',
      '/api/v1/patient/devices/${Uri.encodeComponent(deviceId)}/bind',
    );
  }

  List<LinkedPerson> _people(Object? raw) {
    final rows = (raw as List?) ?? const [];
    return [
      for (final row in rows)
        LinkedPerson.fromJson(row as Map<String, dynamic>),
    ];
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, [
    Map<String, dynamic>? body,
  ]) async {
    final response = await _client
        .send(
          http.Request(method, _uri(path))
            ..headers.addAll({
              'Authorization': 'Bearer $token',
              if (body != null) 'Content-Type': 'application/json',
            })
            ..body = body == null ? '' : jsonEncode(body),
        )
        .timeout(const Duration(seconds: 12));
    final text = await response.stream.bytesToString();
    final decoded = text.isEmpty ? <String, dynamic>{} : jsonDecode(text);
    final json = decoded is Map<String, dynamic>
        ? decoded
        : <String, dynamic>{};
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw ClinicalException(
        json['error']?.toString() ?? 'request failed',
        statusCode: response.statusCode,
      );
    }
    return json;
  }

  Uri _uri(String path) {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    final uri = Uri.parse('$root$path');
    return uri;
  }
}

ReminderDraft medicationReminder(ReminderEngine engine, RxItem item) {
  return engine.schedule(
    scheduleId: 'rx-${item.id}',
    kind: 'MEDICATION',
    due: DateTime.now().toUtc().add(const Duration(minutes: 15)),
  );
}

/// Keeps the account session type visible to screens that only need the role.
typedef SignedInAccount = AccountSession;

/// The moment in UTC, cut to the minute, as the server writes it.
String utcMinute(DateTime at) =>
    '${at.toUtc().toIso8601String().substring(0, 16)}:00Z';
