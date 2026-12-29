/** How far magnetic north is from true north (World Magnetic Model), loaded on demand. */

/** In degrees, positive to the east. */
export async function declinationAt(lat: number, lng: number, date = new Date()): Promise<number> {
  const { default: geomagnetism } = await import('geomagnetism')
  return geomagnetism.model(date).point([lat, lng]).decl
}
