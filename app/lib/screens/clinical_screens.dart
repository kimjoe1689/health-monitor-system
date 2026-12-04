import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/clinical/clinical.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/reminders/reminder_engine.dart';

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

class PrescriptionListScreen extends StatelessWidget {
  const PrescriptionListScreen({
    super.key,
    required this.items,
    this.engine,
    this.onReminded,
  });

  final List<RxItem> items;
  final ReminderEngine? engine;
  final ValueChanged<ReminderDraft>? onReminded;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l.clinicalMyRx)),
      body: ListView(
        children: [
          for (final item in items)
            ListTile(
              title: Text(item.medication),
              subtitle: Text(
                '${item.dosage} · ${item.frequency} · ${l.clinicalDays(item.days)}\n${item.doctorName} · ${item.specialty}\n${item.instructions}',
              ),
              trailing: TextButton(
                onPressed: engine == null
                    ? null
                    : () {
                        final draft = medicationReminder(engine!, item);
                        onReminded?.call(draft);
                      },
                child: Text(l.clinicalMakeReminder),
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
              trailing: FilledButton(
                onPressed: _approved
                    ? () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => DoctorRxScreen(
                            client: widget.client,
                            approved: true,
                            patientId: patient.userId,
                          ),
                        ),
                      )
                    : null,
                child: Text(l.clinicalPrescribe),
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
  });

  final ClinicalClient client;
  final bool approved;
  final int patientId;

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
