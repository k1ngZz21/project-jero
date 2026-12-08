// ReliefNet — MongoDB seed documents (Field Reports)
// Note the different shapes of `details` per disaster type: this is why a
// document database fits field reports.
import { Int32 } from 'mongodb';

const int = (n) => new Int32(n);

export function seedIncidents(now = new Date()) {
  const hoursAgo = (h) => new Date(now.getTime() - h * 3600_000);
  return [
    {
      type: 'flood',
      title: 'Riverside flooding after continuous rain',
      location: { barangay: 'Brgy. Mabini', municipality: 'Tacloban City', coordinates: { lat: 11.2443, lng: 125.0039 } },
      severity: int(4),
      status: 'reported',
      affectedFamilies: int(86),
      details: { waterLevelCm: int(120), roadsPassable: false, evacuationCenter: 'Mabini Elementary School' },
      needs: [
        { item: 'Family food pack', quantity: int(86) },
        { item: 'Drinking water, 6 L', quantity: int(172) },
      ],
      timeline: [{ at: hoursAgo(5), action: 'reported', by: 'Brgy. Mabini DRRM desk' }],
      reportedAt: hoursAgo(5),
    },
    {
      type: 'fire',
      title: 'Residential fire in coastal community',
      location: { barangay: 'Brgy. Pasil', municipality: 'Cebu City' },
      severity: int(3),
      status: 'reported',
      affectedFamilies: int(24),
      details: { housesBurned: int(18), cause: 'under investigation', bfpAlarmLevel: 'Task Force Alpha' },
      needs: [
        { item: 'Tarpaulin, 4 x 6 m', quantity: int(24) },
        { item: 'Family hygiene kit', quantity: int(24) },
      ],
      timeline: [{ at: hoursAgo(2), action: 'reported', by: 'BFP Cebu City' }],
      reportedAt: hoursAgo(2),
    },
    {
      type: 'landslide',
      title: 'Landslide blocks upland access road',
      location: { barangay: 'Brgy. Lantawan', municipality: 'Leon, Iloilo' },
      severity: int(2),
      status: 'approved',
      affectedFamilies: int(12),
      details: { roadBlockedKm: 1.5, slopeStillMoving: true },
      needs: [{ item: 'Family food pack', quantity: int(12) }],
      timeline: [
        { at: hoursAgo(20), action: 'reported', by: 'MDRRMO Leon' },
        { at: hoursAgo(18), action: 'approved', by: 'Provincial Ops Center' },
      ],
      reportedAt: hoursAgo(20),
    },
  ];
}
