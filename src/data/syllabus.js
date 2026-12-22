// Class 11 syllabus with lecture counts (from the batch course-flow PDF).
// To add Class 12 later, append chapters with classLevel: 12. Existing progress is never touched
// by a syllabus sync: only name/order/lecture count are updated, matched by `key`.

export const SUBJECTS = ['physics', 'chemistry', 'maths'];

const physics = [
  ['Basic Motion & Calculus for NLM', 2],
  ["Newton's Laws of Motion & Friction", 9],
  ['Circular Motion', 10],
  ['Work, Power & Energy', 13],
  ['Center of Mass, Linear Momentum & Collision', 14],
  ['Rotational Motion', 8],
  ['Elasticity, Thermal Expansion, Calorimetry & Heat Transfer', 11],
  ['KTG & Thermodynamics', 7],
  ['Fluid Mechanics', 13],
  ['Simple Harmonic Motion', 4],
  ['Waves', 4],
  ['Vector', 6],
  ['Units and Dimensions, Error', 6],
  ['Gravitation', 8],
  ['Kinematics', 6],
];

const chemistry = [
  ['Quantum Number & Electronic Configuration', 8, 'inorganic'],
  ['Periodic Table & Periodic Properties', 9, 'inorganic'],
  ['Mole Concept & Concentration Terms', 16, 'physical'],
  ['Atomic Structure', 14, 'physical'],
  ['Chemical Bonding', 28, 'inorganic'],
  ['State of Matter (Ideal Gas)', 12, 'physical'],
  ['Chemical Equilibrium', 8, 'physical'],
  ['Redox Reactions', 12, 'physical'],
  ['Ionic Equilibrium', 12, 'physical'],
  ['Thermodynamics', 2, 'physical'],
  ['Thermochemistry', 2, 'physical'],
  ['Nomenclature (BOC & IUPAC)', 8, 'organic'],
  ['Isomerism', 16, 'organic'],
  ['General Organic Chemistry', 16, 'organic'],
  ['Hydrocarbon', 20, 'organic'],
];

const maths = [
  ['Trigonometric Functions', 18],
  ['Binomial Theorem', 7],
  ['Permutation & Combination', 13],
  ['Straight Line', 13],
  ['Circle', 9],
  ['Parabola', 7],
  ['Ellipse', 7],
  ['Hyperbola', 6],
  ['Complex Number', 9],
  ['Statistics', 3],
  ['Quadratic Equation', 9],
  ['Sequence & Series', 9],
];

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function build(subject, rows, classLevel = 11) {
  return rows.map(([name, totalLectures, branch = ''], i) => ({
    key: `${classLevel}-${subject}-${slug(name)}`,
    classLevel,
    subject,
    branch,
    name,
    order: i + 1,
    totalLectures,
  }));
}

export const SYLLABUS = [
  ...build('physics', physics),
  ...build('chemistry', chemistry),
  ...build('maths', maths),
];

// Old deployments may still have retired chapters in MongoDB.
export const syllabusFilter = () => ({ key: { $in: SYLLABUS.map((ch) => ch.key) } });
