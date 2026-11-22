import 'server-only';
import {cache} from 'react';
import {fetchPublicQuestion,fetchPublicQuestions} from './public-api';
// Metadata and body share one read for this request, never a cross-request content cache.
export const readPublicPost=cache(fetchPublicQuestion);
export const readPublicPosts=fetchPublicQuestions;
