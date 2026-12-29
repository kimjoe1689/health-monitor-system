import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';
import 'package:bylwapp/ui/reading_status.dart';

class DoctorDirectoryScreen extends StatefulWidget {
  const DoctorDirectoryScreen({
    super.key,
    required this.client,
    this.onSelected,
  });

  final ClinicalClient client;
  final ValueChanged<DoctorCard>? onSelected;

  @override
  State<DoctorDirectoryScreen> createState() => _DoctorDirectoryScreenState();
}

class _DoctorDirectoryScreenState extends State<DoctorDirectoryScreen> {
  final _query = TextEditingController();
  List<DoctorCard> _doctors = const [];
  DoctorCard? _current;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final doctors = await widget.client.approvedDoctors(query: _query.text);
      final current = await widget.client.myDoctor();
      if (mounted) {
        setState(() {
          _doctors = doctors;
          _current = current;
          _error = null;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = context.l10n.clinicalNetwork);
    }
  }

  Future<void> _select(DoctorCard doctor) async {
    final chosen = await widget.client.selectDoctor(doctor.userId);
    widget.onSelected?.call(chosen);
    if (mounted) setState(() => _current = chosen);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalChooseDoctor)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_current != null)
            Text(l.clinicalCurrentDoctor(_current!.name, _current!.specialty)),
          TextField(
            key: const ValueKey('doctor-search'),
            controller: _query,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(labelText: l.clinicalSearch),
            onSubmitted: (_) => _load(),
          ),
          if (_error != null) Text(_error!),
          for (final doctor in _doctors)
            ListTile(
              title: Text(doctor.name),
              subtitle: Text(
                '${doctor.specialty} · ${doctor.hospital} · ${l.clinicalYears(doctor.years)}\n${doctor.bio}',
              ),
              trailing: FilledButton(
                onPressed: () => _select(doctor),
                child: Text(l.clinicalSelect),
              ),
            ),
        ],
      ),
    );
  }
}

class PrescriptionListScreen extends StatefulWidget {
  const PrescriptionListScreen({
    super.key,
    this.items = const [],
    this.intakes = const [],
    this.client,
    this.engine,
    this.onReminded,
    this.forCaregiver = false,
  });

  final List<RxItem> items;
  final List<IntakeMark> intakes;
  final ClinicalClient? client;
  final ReminderEngine? engine;
  final ValueChanged<ReminderDraft>? onReminded;
  final bool forCaregiver;

  @override
  State<PrescriptionListScreen> createState() => _PrescriptionListScreenState();
}

class _PrescriptionListScreenState extends State<PrescriptionListScreen> {
  late List<RxItem> _items = widget.items;
  late List<IntakeMark> _intakes = widget.intakes;
  String? _note;

  @override
  void initState() {
    super.initState();
    if (widget.client != null && widget.items.isEmpty) {
      _reload();
    }
  }

  Future<void> _reload() async {
    final bundle = await widget.client!.myPrescriptionBundle();
    if (mounted) {
      setState(() {
        _items = bundle.items;
        _intakes = bundle.intakes;
      });
    }
  }

  bool _taken(int id) => _intakes.any(
    (item) => item.prescriptionId == id && item.status == 'taken',
  );

  String _slot() {
    final now = DateTime.now().toUtc();
    final month = now.month.toString().padLeft(2, '0');
    final day = now.day.toString().padLeft(2, '0');
    final hour = now.hour.toString().padLeft(2, '0');
    return '${now.year}-$month-${day}T$hour:00:00Z';
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalMyRx)),
      body: ListView(
        children: [
          if (_note != null) Text(_note!, key: const ValueKey('intake-note')),
          for (final item in _items)
            ListTile(
              title: Text(item.medication),
              subtitle: Text(
                '${item.dosage} · ${item.frequency} · ${l.clinicalDays(item.days)}\n${item.doctorName} · ${item.specialty}\n${item.instructions}\n${_taken(item.id) ? l.intakeDone : l.intakePending}',
              ),
              trailing: Wrap(
                spacing: 4,
                children: [
                  TextButton(
                    onPressed: widget.engine == null
                        ? null
                        : () {
                            final draft = medicationReminder(
                              widget.engine!,
                              item,
                            );
                            widget.onReminded?.call(draft);
                            setState(() => _note = l.monitorReminderSaved);
                          },
                    child: Text(l.clinicalMakeReminder),
                  ),
                  TextButton(
                    key: ValueKey('intake-${item.id}'),
                    onPressed: widget.client == null || _taken(item.id)
                        ? null
                        : () async {
                            final mark = await widget.client!.markIntake(
                              item.id,
                              scheduled: _slot(),
                            );
                            if (!mounted) return;
                            setState(() {
                              _intakes = [..._intakes, mark];
                              _note = l.intakeDone;
                            });
                          },
                    child: Text(
                      widget.forCaregiver ? l.intakeAssist : l.intakeTaken,
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class DoctorCredentialScreen extends StatefulWidget {
  const DoctorCredentialScreen({
    super.key,
    required this.client,
    this.pickFile,
  });

  final ClinicalClient client;
  final Future<LicenseFile?> Function()? pickFile;

  @override
  State<DoctorCredentialScreen> createState() => _DoctorCredentialScreenState();
}

class _DoctorCredentialScreenState extends State<DoctorCredentialScreen> {
  final _specialty = TextEditingController();
  final _hospital = TextEditingController();
  final _years = TextEditingController(text: '0');
  final _bio = TextEditingController();
  final _license = TextEditingController();
  DoctorCard? _profile;
  String? _error;

  @override
  void initState() {
    super.initState();
    widget.client.myProfile().then((profile) {
      if (!mounted) return;
      _specialty.text = profile.specialty;
      _hospital.text = profile.hospital;
      _years.text = '${profile.years}';
      _bio.text = profile.bio;
      setState(() => _profile = profile);
    });
  }

  @override
  void dispose() {
    _specialty.dispose();
    _hospital.dispose();
    _years.dispose();
    _bio.dispose();
    _license.dispose();
    super.dispose();
  }

  Future<void> _upload() async {
    final l = context.l10n;
    final file = await widget.pickFile?.call();
    if (file == null) return;
    if (licenseProblem(file) != null) {
      setState(() => _error = l.clinicalFileRejected);
      return;
    }
    try {
      final profile = await widget.client.uploadLicense(
        number: _license.text,
        file: file,
      );
      if (mounted) setState(() => _profile = profile);
    } on ClinicalException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final status = _profile?.status ?? 'unverified';
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalCredentials)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l.clinicalStatus(status), key: const ValueKey('doctor-status')),
          if ((_profile?.reviewNote ?? '').isNotEmpty)
            Text(_profile!.reviewNote),
          TextField(
            controller: _specialty,
            decoration: InputDecoration(labelText: l.clinicalSpecialty),
          ),
          TextField(
            controller: _hospital,
            decoration: InputDecoration(labelText: l.clinicalHospital),
          ),
          TextField(
            controller: _years,
            decoration: InputDecoration(labelText: l.clinicalYearsLabel),
          ),
          TextField(
            controller: _bio,
            decoration: InputDecoration(labelText: l.clinicalBio),
          ),
          FilledButton(
            onPressed: () async {
              final profile = await widget.client.saveProfile(
                specialty: _specialty.text,
                hospital: _hospital.text,
                years: int.tryParse(_years.text) ?? 0,
                bio: _bio.text,
              );
              if (mounted) setState(() => _profile = profile);
            },
            child: Text(l.commonSave),
          ),
          TextField(
            key: const ValueKey('license-number'),
            controller: _license,
            decoration: InputDecoration(labelText: l.clinicalLicense),
          ),
          FilledButton.tonal(onPressed: _upload, child: Text(l.clinicalUpload)),
          if (_error != null)
            Text(_error!, key: const ValueKey('credential-error')),
        ],
      ),
    );
  }
}

class DoctorPatientsScreen extends StatefulWidget {
  const DoctorPatientsScreen({super.key, required this.client});

  final ClinicalClient client;

  @override
  State<DoctorPatientsScreen> createState() => _DoctorPatientsScreenState();
}

class _DoctorPatientsScreenState extends State<DoctorPatientsScreen> {
  var _approved = false;
  List<DoctorCard> _patients = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final profile = await widget.client.myProfile();
    final patients = await widget.client.myPatients();
    if (mounted) {
      setState(() {
        _approved = profile.status == 'approved';
        _patients = patients;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalPrescribe)),
      body: ListView(
        children: [
          if (!_approved)
            Text(l.clinicalNeedApproval, key: const ValueKey('rx-locked')),
          for (final patient in _patients)
            ListTile(
              title: Directionality(
                textDirection: TextDirection.ltr,
                child: Text(patient.email),
              ),
              subtitle: Text(patient.name),
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => PatientMetricsScreen(
                    client: widget.client,
                    patientId: patient.userId,
                    patientLabel: patient.email,
                    approved: _approved,
                  ),
                ),
              ),
              trailing: FilledButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => PatientMetricsScreen(
                      client: widget.client,
                      patientId: patient.userId,
                      patientLabel: patient.email,
                      approved: _approved,
                    ),
                  ),
                ),
                child: Text(l.monitorMetrics),
              ),
            ),
        ],
      ),
    );
  }
}

class DoctorRxScreen extends StatefulWidget {
  const DoctorRxScreen({
    super.key,
    required this.client,
    required this.approved,
    required this.patientId,
    this.referenceEventId = '',
    this.referenceNote = '',
  });

  final ClinicalClient client;
  final bool approved;
  final int patientId;
  final String referenceEventId;
  final String referenceNote;

  @override
  State<DoctorRxScreen> createState() => _DoctorRxScreenState();
}

class _DoctorRxScreenState extends State<DoctorRxScreen> {
  final _med = TextEditingController();
  final _dose = TextEditingController();
  final _freq = TextEditingController();
  final _days = TextEditingController(text: '7');
  String? _message;

  @override
  void dispose() {
    _med.dispose();
    _dose.dispose();
    _freq.dispose();
    _days.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalPrescribe)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (!widget.approved)
            Text(l.clinicalNeedApproval, key: const ValueKey('rx-locked')),
          TextField(
            controller: _med,
            decoration: InputDecoration(labelText: l.clinicalMedication),
            enabled: widget.approved,
          ),
          TextField(
            controller: _dose,
            decoration: InputDecoration(labelText: l.clinicalDosage),
            enabled: widget.approved,
          ),
          TextField(
            controller: _freq,
            decoration: InputDecoration(labelText: l.clinicalFrequency),
            enabled: widget.approved,
          ),
          TextField(
            controller: _days,
            decoration: InputDecoration(labelText: l.clinicalDuration),
            enabled: widget.approved,
          ),
          FilledButton(
            onPressed: widget.approved
                ? () async {
                    await widget.client.prescribe(
                      patientId: widget.patientId,
                      medication: _med.text,
                      dosage: _dose.text,
                      frequency: _freq.text,
                      days: int.tryParse(_days.text) ?? 0,
                      referenceEventId: widget.referenceEventId,
                      referenceNote: widget.referenceNote,
                    );
                    if (mounted) {
                      setState(() => _message = l.clinicalPrescribed);
                    }
                  }
                : null,
            child: Text(l.clinicalPrescribe),
          ),
          if (_message != null) Text(_message!),
        ],
      ),
    );
  }
}

class PatientMetricsScreen extends StatefulWidget {
  const PatientMetricsScreen({
    super.key,
    required this.client,
    required this.patientId,
    required this.patientLabel,
    required this.approved,
  });

  final ClinicalClient client;
  final int patientId;
  final String patientLabel;
  final bool approved;

  @override
  State<PatientMetricsScreen> createState() => _PatientMetricsScreenState();
}

class _PatientMetricsScreenState extends State<PatientMetricsScreen> {
  List<VitalPoint> _points = const [];
  var _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final points = await widget.client.patientMetrics(widget.patientId);
    if (mounted) {
      setState(() {
        _points = points;
        _loading = false;
      });
    }
  }

  VitalPoint? _latest(String type) {
    for (final point in _points) {
      if (point.type == type) return point;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final latest = _points.isEmpty ? null : _points.first;
    return Scaffold(
      key: const ValueKey('patient-metrics'),
      appBar: AppBar(
        title: Text(l.monitorMetrics),
        actions: [
          IconButton(
            key: const ValueKey('metrics-refresh'),
            onPressed: _load,
            icon: const Icon(Icons.refresh),
            tooltip: l.monitorRefresh,
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Directionality(
            textDirection: TextDirection.ltr,
            child: Text(
              widget.patientLabel,
              key: const ValueKey('metrics-patient'),
            ),
          ),
          Text(l.readingNotDiagnosis),
          if (_loading) Text(l.monitorLoading),
          if (!_loading && _points.isEmpty)
            Text(l.monitorEmpty, key: const ValueKey('metrics-empty')),
          _MetricCard(
            title: l.monitorLatestBp,
            point: _latest('blood_pressure'),
            cardKey: 'metric-bp',
          ),
          _MetricCard(
            title: l.monitorLatestHr,
            point: _latest('heart_rate'),
            cardKey: 'metric-hr',
          ),
          _MetricCard(
            title: l.monitorLatestSpo2,
            point: _latest('spo2'),
            cardKey: 'metric-spo2',
          ),
          _MetricCard(
            title: l.monitorLatestTemp,
            point: _latest('temperature'),
            cardKey: 'metric-temp',
          ),
          Text(l.monitorHistory),
          for (final point in _points)
            ListTile(
              title: Text(
                [
                  readingTypeLabel(l, point.type),
                  readingValueText(point),
                ].where((part) => part.isNotEmpty).join(' · '),
              ),
              subtitle: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(readingTimeText(context, point.at)),
                  ReadingStatusBadge(point: point),
                ],
              ),
            ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: FilledButton(
            key: const ValueKey('metrics-prescribe'),
            onPressed: widget.approved
                ? () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => DoctorRxScreen(
                        client: widget.client,
                        approved: true,
                        patientId: widget.patientId,
                        referenceEventId: latest?.eventId ?? '',
                        referenceNote: latest == null ? '' : latest.type,
                      ),
                    ),
                  )
                : null,
            child: Text(l.monitorPrescribe),
          ),
        ),
      ),
    );
  }
}

class _MetricCard extends StatelessWidget {
  const _MetricCard({
    required this.title,
    required this.point,
    required this.cardKey,
  });

  final String title;
  final VitalPoint? point;
  final String cardKey;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final reading = point;
    return Card(
      key: ValueKey(cardKey),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            if (reading == null)
              Text(l.monitorEmpty)
            else ...[
              Text(
                readingValueText(reading),
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              ReadingStatusBadge(point: reading, latest: true),
              ReadingStatusDetail(point: reading),
              Text(readingTimeText(context, reading.at)),
            ],
          ],
        ),
      ),
    );
  }
}

class CaregiversScreen extends StatefulWidget {
  const CaregiversScreen({super.key, required this.client});

  final ClinicalClient client;

  @override
  State<CaregiversScreen> createState() => _CaregiversScreenState();
}

class _CaregiversScreenState extends State<CaregiversScreen> {
  final _email = TextEditingController();
  List<LinkedPerson> _people = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final people = await widget.client.myCaregivers();
    if (mounted) setState(() => _people = people);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      key: const ValueKey('caregivers-page'),
      appBar: AppBar(title: Text(l.caregiversTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            key: const ValueKey('caregiver-email'),
            controller: _email,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(labelText: l.caregiversEmail),
          ),
          FilledButton(
            onPressed: () async {
              try {
                await widget.client.bindCaregiver(_email.text.trim());
                await _load();
                if (mounted) setState(() => _error = null);
              } on ClinicalException catch (error) {
                if (mounted) setState(() => _error = error.message);
              }
            },
            child: Text(l.caregiversBind),
          ),
          if (_error != null)
            Text(_error!, key: const ValueKey('caregiver-error')),
          if (_people.isEmpty) Text(l.caregiversEmpty),
          for (final person in _people)
            ListTile(
              title: Directionality(
                textDirection: TextDirection.ltr,
                child: Text(person.email),
              ),
              subtitle: Text(person.name),
              trailing: TextButton(
                onPressed: () async {
                  await widget.client.unbindCaregiver(person.id);
                  await _load();
                },
                child: Text(l.caregiversUnbind),
              ),
            ),
        ],
      ),
    );
  }
}

class CaregiverCareScreen extends StatefulWidget {
  const CaregiverCareScreen({
    super.key,
    required this.client,
    this.engine,
    this.onReminded,
  });

  final ClinicalClient client;
  final ReminderEngine? engine;
  final ValueChanged<ReminderDraft>? onReminded;

  @override
  State<CaregiverCareScreen> createState() => _CaregiverCareScreenState();
}

class _CaregiverCareScreenState extends State<CaregiverCareScreen> {
  List<LinkedPerson> _patients = const [];
  RxBundle? _bundle;
  int? _patientId;
  String? _note;

  @override
  void initState() {
    super.initState();
    _loadPatients();
  }

  Future<void> _loadPatients() async {
    final patients = await widget.client.caregiverPatients();
    if (!mounted) return;
    setState(() => _patients = patients);
    if (patients.isNotEmpty) await _open(patients.first);
  }

  Future<void> _open(LinkedPerson patient) async {
    final bundle = await widget.client.caregiverPrescriptions(patient.id);
    if (mounted) {
      setState(() {
        _patientId = patient.id;
        _bundle = bundle;
      });
    }
  }

  String _slot() {
    final now = DateTime.now().toUtc();
    final month = now.month.toString().padLeft(2, '0');
    final day = now.day.toString().padLeft(2, '0');
    final hour = now.hour.toString().padLeft(2, '0');
    return '${now.year}-$month-${day}T$hour:00:00Z';
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final bundle = _bundle;
    return Scaffold(
      key: const ValueKey('caregiver-care'),
      appBar: AppBar(title: Text(l.careTitle)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_patients.isEmpty) Text(l.careEmpty),
          for (final patient in _patients)
            ListTile(
              title: Directionality(
                textDirection: TextDirection.ltr,
                child: Text(patient.email),
              ),
              subtitle: Text(patient.name),
              onTap: () => _open(patient),
            ),
          if (bundle != null) ...[
            Text(l.careRx),
            for (final item in bundle.items)
              ListTile(
                title: Text(item.medication),
                subtitle: Text(
                  bundle.taken(item.id) ? l.intakeDone : l.intakePending,
                ),
                trailing: Wrap(
                  children: [
                    TextButton(
                      onPressed: widget.engine == null
                          ? null
                          : () {
                              final draft = medicationReminder(
                                widget.engine!,
                                item,
                              );
                              widget.onReminded?.call(draft);
                              setState(() => _note = l.monitorReminderSaved);
                            },
                      child: Text(l.clinicalMakeReminder),
                    ),
                    TextButton(
                      key: ValueKey('care-intake-${item.id}'),
                      onPressed: bundle.taken(item.id)
                          ? null
                          : () async {
                              final mark = await widget.client.markIntake(
                                item.id,
                                scheduled: _slot(),
                              );
                              if (!mounted || _patientId == null) return;
                              setState(() {
                                _bundle = RxBundle(
                                  items: bundle.items,
                                  intakes: [...bundle.intakes, mark],
                                );
                                _note = l.intakeDone;
                              });
                            },
                      child: Text(l.intakeAssist),
                    ),
                  ],
                ),
              ),
          ],
          if (_note != null) Text(_note!, key: const ValueKey('care-note')),
        ],
      ),
    );
  }
}
