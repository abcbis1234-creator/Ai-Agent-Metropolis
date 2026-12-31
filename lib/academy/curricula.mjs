import * as binarySearch from './binary-search.mjs';
import * as python from './python-fundamentals.mjs';
import * as construction from './program-construction.mjs';

export const DEFAULT_CURRICULUM = 'binary-search';
const curricula = Object.freeze([
  { id: DEFAULT_CURRICULUM, title: 'Binary search', module: binarySearch },
  { id: 'python-fundamentals', title: 'Python fundamentals', module: python },
  { id: 'program-construction', title: 'Program construction', module: construction },
].map(Object.freeze));

export const curriculumFor = id => curricula.find(curriculum => curriculum.id === id);
export const curriculumForTopic = id => curricula.find(curriculum => curriculum.module.topicFor(id));
export const curriculumSummaries = () => curricula.map(({ id, title, module }) => ({
  id, title, curriculumVersion: module.CURRICULUM_VERSION, graderVersion: module.GRADER_VERSION,
}));
