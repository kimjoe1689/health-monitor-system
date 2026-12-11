/// Names seen from a Magene H303. The local name is sometimes "H303",
/// "Magene H303", or "H-303", and it is not always in the same packet as
/// the Heart Rate service.
bool heartRateName(String advertisedName) {
  final name = advertisedName.toUpperCase();
  final compact = name.replaceAll(RegExp(r'[^A-Z0-9]'), '');
  return compact.contains('H303') ||
      name.contains('MAGENE') ||
      name.contains('HRM') ||
      name.startsWith('MHR') ||
      advertisedName.contains('心率');
}

/// Bluetooth appearance values for a heart-rate sensor and a chest belt.
const heartRateGenericAppearance = 0x0340;
const heartRateBeltAppearance = 0x0341;

bool heartRateAppearance(int? appearance) {
  return appearance == heartRateGenericAppearance ||
      appearance == heartRateBeltAppearance;
}
