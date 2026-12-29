import { describe, expect, it } from 'vitest';
import {
  buildLinkedInPostUrl,
  classifyLinkedInPostFormat,
  extractLinkedInImageUrn,
  extractLinkedInPostCaption,
} from '../src/server/connectors/linkedin-organic.js';

describe('LinkedIn Organic post content helpers', () => {
  it('builds valid LinkedIn feed update URLs for share and ugcPost URNs', () => {
    expect(buildLinkedInPostUrl('urn:li:share:7132564752928563200')).toBe(
      'https://www.linkedin.com/feed/update/urn:li:share:7132564752928563200/'
    );
    expect(buildLinkedInPostUrl('urn:li:ugcPost:7132402731377438720')).toBe(
      'https://www.linkedin.com/feed/update/urn:li:ugcPost:7132402731377438720/'
    );
    expect(buildLinkedInPostUrl('')).toBe('');
  });

  it('classifies LinkedIn post formats accurately', () => {
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:video:123' } } })).toBe('LinkedIn Video');
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:document:123' } } })).toBe('LinkedIn Document');
    expect(classifyLinkedInPostFormat({ content: { multiImage: { images: [{ id: 'urn:li:image:1' }] } } })).toBe(
      'LinkedIn Carousel'
    );
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:image:123' } } })).toBe('LinkedIn Image');
    expect(classifyLinkedInPostFormat({ content: { article: { title: 'USC News' } } })).toBe('LinkedIn Article');
    expect(classifyLinkedInPostFormat({ content: { poll: { question: 'Which topic?' } } })).toBe('LinkedIn Poll');
    expect(classifyLinkedInPostFormat({ reshareContext: { parent: 'urn:li:share:999' } })).toBe('LinkedIn Repost');
    expect(classifyLinkedInPostFormat({})).toBe('LinkedIn Post');
  });

  it('extracts image URNs and cleans LinkedIn mention/hashtag markup from captions', () => {
    expect(extractLinkedInImageUrn({ content: { media: { id: 'urn:li:image:abc' } } })).toBe('urn:li:image:abc');
    expect(extractLinkedInImageUrn({ content: { multiImage: { images: [{ id: 'urn:li:image:def' }] } } })).toBe(
      'urn:li:image:def'
    );
    expect(extractLinkedInImageUrn({ content: { article: { thumbnail: 'urn:li:image:ghi' } } })).toBe(
      'urn:li:image:ghi'
    );
    expect(extractLinkedInImageUrn({ content: { media: { id: 'urn:li:video:123' } } })).toBeNull();

    const cap = extractLinkedInPostCaption(
      {
        commentary:
          'Proud of @[Keck Medicine of USC](urn:li:organization:899708) advancing {hashtag|\\#|Neuroscience} care!\nRead more.',
      },
      'LinkedIn Post'
    );
    expect(cap).toBe('Proud of Keck Medicine of USC advancing #Neuroscience care! Read more.');
  });
});
