// Shots use normalized local time. No camera or prop depends on a frame
// number from another shot, including after narration alignment.
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hex = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

function checkTrack(track, width, path, errors, within = () => true) {
  const fail = (message) => errors.push({ message, path });
  if (!Array.isArray(track) || !track.length) return fail('A nonempty keyframe track is required');
  let last = -1;
  for (const [i, key] of track.entries()) {
    if (!Array.isArray(key) || key.length !== width || !key.every(Number.isFinite)) {
      return fail(`Key ${i} must contain ${width} finite numbers`);
    }
    const t = key[0];
    if ((i === 0 && t !== 0) || t <= last || t > 1)
      return fail('Key times must start at zero and increase through at most one');
    if (!within(key)) return fail(`Invalid value at key ${i}`);
    last = t;
  }
}

export function checkPrizeStage(data) {
  const errors = [];
  const cast = new Set();
  for (const [index, actor] of (Array.isArray(data.characters) ? data.characters : []).entries()) {
    if (!record(actor)) continue;
    if (typeof actor.id !== 'string' || !actor.id.trim() || cast.has(actor.id)) {
      errors.push({ message: 'Each figure needs a unique ID', path: ['characters', index, 'id'] });
    }
    cast.add(actor.id);
    if (actor.hair !== undefined && !['buns', 'cap'].includes(actor.hair)) {
      errors.push({ message: 'Unknown prize hair preset', path: ['characters', index, 'hair'] });
    }
    if (!hex(actor.color) || (actor.skin !== undefined && !hex(actor.skin))) {
      errors.push({ message: 'Prize paint must be #RRGGBB', path: ['characters', index] });
    }
  }
  if (!cast.size) errors.push({ message: 'Missing prize cast', path: ['characters'] });
  if (data.lights?.length)
    errors.push({ message: 'Town lanterns are unavailable on the prize stage', path: ['lights'] });
  for (const [index, shot] of (Array.isArray(data.scenes) ? data.scenes : []).entries()) {
    const stage = shot?.stage;
    const path = ['scenes', index, 'stage'];
    const fail = (field, message) => errors.push({ message, path: [...path, field] });
    if (!record(stage) || !record(stage.poses)) {
      fail('poses', 'A prize shot needs stage.poses and a camera');
      continue;
    }
    if (stage.set !== undefined && !['pit', 'tray', 'console'].includes(stage.set))
      fail('set', 'Unknown prize set');
    checkTrack(stage.camera, 8, [...path, 'camera'], errors, (k) => k[3] > k[6] + 0.15);
    const actors = Object.keys(stage.poses);
    if (!actors.length && !stage.claw && !stage.coin && !stage.puppy)
      fail('poses', 'No subject in this shot');
    for (const [id, values] of Object.entries(stage.poses)) {
      if (!cast.has(id)) fail('poses', `Unknown figure ${id}`);
      checkTrack(
        values,
        11,
        [...path, 'poses', id],
        errors,
        (k) =>
          k[7] >= 0 && k[7] <= 1 && Math.abs(k[8]) <= 1 && Math.abs(k[9]) <= 1 && k[10] >= 0 && k[10] <= 1,
      );
    }
    if (stage.speaker !== undefined && !actors.includes(stage.speaker))
      fail('speaker', 'A talking figure must appear in this shot');
    if (
      stage.link !== undefined &&
      (stage.link !== 1 || actors.length !== 2 || !actors.includes(data.characters?.[0]?.id))
    ) {
      fail('link', 'The magnetic clasp requires a pair including the lead');
    }
    if (stage.claw !== undefined)
      checkTrack(stage.claw, 6, [...path, 'claw'], errors, (k) => k[4] >= 0 && k[4] <= 1);
    if (stage.coin !== undefined) checkTrack(stage.coin, 6, [...path, 'coin'], errors, (k) => k[5] > 0);
    if (stage.puppy !== undefined) checkTrack(stage.puppy, 5, [...path, 'puppy'], errors);
  }
  return errors;
}
