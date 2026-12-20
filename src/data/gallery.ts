import type { ImageMetadata } from 'astro';

import blueHeadtie from '../assets/photos/blue-headtie.jpg';
import mamaAndChildren from '../assets/photos/mama-and-children.jpg';
import face from '../assets/photos/blue-headtie-face.jpg';
import goldGele from '../assets/photos/gold-gele.jpg';
import whitePlaid from '../assets/photos/white-plaid.jpg';
import whiteLace from '../assets/photos/white-lace.jpg';
import seatedYellow from '../assets/photos/seated-yellow.jpg';
import redGele from '../assets/photos/red-gele.jpg';
import pinkLace from '../assets/photos/pink-lace.jpg';
import ogonnayaWedding from '../assets/photos/ogonnaya-wedding.jpg';
import mamaAllSeven from '../assets/photos/photospeaks/p11-01-mama-with-all-seven-children.jpg';
import mamaFourSons from '../assets/photos/photospeaks/p12-01-mama-with-four-sons.jpg';
import mamaThreeDaughters from '../assets/photos/photospeaks/p12-02-mama-with-three-daughters.jpg';
import mamaSonsGrandson from '../assets/photos/photospeaks/p12-03-mama-with-sons-and-grandson.jpg';
import mamaRelatives from '../assets/photos/photospeaks/p12-04-mama-with-relatives.jpg';
import mamaThreeGrandsons from '../assets/photos/photospeaks/p12-05-mama-with-three-grandsons.jpg';
import mamaFidelisWife from '../assets/photos/photospeaks/p10-02-mama-with-fidelis-and-wife.jpg';
import mamaNnennayaGrandson from '../assets/photos/photospeaks/p10-03-mama-with-nnennaya-and-grandson.jpg';
import mamaOgonnayaSon from '../assets/photos/photospeaks/p10-04-mama-with-ogonnaya-and-son.jpg';
import mamaOgbonnayaWife from '../assets/photos/photospeaks/p10-05-mama-with-ogbonnaya-and-wife.jpg';
import mamaFelixWife from '../assets/photos/photospeaks/p11-02-mama-with-felix-and-wife.jpg';
import mamaOnyemaechiChioma from '../assets/photos/photospeaks/p11-03-mama-with-onyemaechi-and-chioma.jpg';
import mamaFidelisNnennaya from '../assets/photos/photospeaks/p11-04-mama-with-fidelis-and-nnennaya.jpg';
import mamaFelixFamily from '../assets/photos/photospeaks/p11-05-mama-with-felix-wife-and-son.jpg';
import records from './details.json';

export interface Photo {
  src: ImageMetadata;
  alt: string;
  caption?: string;
  era?: string;
}

// Gallery order. Every photo includes Mama Enyidia; portraits use 4:5 frames and wide family scenes use landscape frames.
const base: Photo[] = [
  { src: blueHeadtie, alt: 'Mama in a white blouse, a blue patterned head-tie and coral beads', caption: 'In her blue head-tie' },
  { src: mamaAndChildren, alt: 'Mama Enyidia in her red gele surrounded by portraits of all seven of her living children on a soft blue floral backdrop', caption: 'Mama Enyidiya & Children' },
  { src: goldGele, alt: 'Mama seated in a gold gele, gold lace blouse and emerald green wrapper holding a silver purse', caption: 'In gold gele and green wrapper' },
  { src: whitePlaid, alt: 'Mama in a white lace blouse, white head-tie, coral beads and navy plaid wrapper', caption: 'In white lace and plaid wrapper' },
  { src: seatedYellow, alt: 'Mama as a younger woman, seated in a yellow blouse and a wine wrapper with gold patterns', caption: 'From a framed family print' },
  { src: whiteLace, alt: 'Mama in a white lace blouse, coral beads and a silver head-tie', caption: 'In white lace and coral beads' },
  { src: redGele, alt: 'Mama smiling in a red and gold head-tie with coral beads', caption: 'Radiant in red' },
  { src: pinkLace, alt: 'Mama in a pink beaded lace blouse, coral beads and a silver head-tie', caption: 'In pink lace' },
  { src: mamaAllSeven, alt: 'Mama Enyidia seated together with all seven of her living children', caption: 'Mama with all seven of her children' },
  { src: mamaFourSons, alt: 'Mama Enyidia seated with her four sons — Mazi Fidelis, Mazi James Ogbonnaya, Pastor Felix and Mazi Onyemaechi', caption: 'Mama with her four sons' },
  { src: mamaThreeDaughters, alt: 'Mama Enyidia seated with her three daughters — Mrs Joy Ogonnaya, Mrs Juliana Nnennaya and Mrs Mary Chioma', caption: 'Mama with her three daughters' },
  { src: mamaSonsGrandson, alt: 'Mama Enyidia seated with her sons and grandson', caption: 'Mama with her sons and grandson' },
  { src: mamaThreeGrandsons, alt: 'Mama Enyidia seated with three of her grandsons', caption: 'Mama with three grandsons' },
  { src: mamaRelatives, alt: 'Mama Enyidia seated together with family members', caption: 'Mama with family members' },
  { src: mamaFidelisWife, alt: 'Mama Enyidia seated between her eldest son Mazi Fidelis Okoro Nwosu and his wife', caption: 'Mama with Mazi Fidelis and his wife' },
  { src: mamaNnennayaGrandson, alt: 'Mama Enyidia seated between her eldest daughter Mrs Juliana Nnennaya Nwobi and her grandson', caption: 'Mama with Mrs Juliana Nnennaya and grandson' },
  { src: mamaOgonnayaSon, alt: 'Mama Enyidia seated between her second daughter Mrs Joy Ogonnaya Amaechi and her son', caption: 'Mama with Mrs Joy Ogonnaya and her son' },
  { src: mamaOgbonnayaWife, alt: 'Mama Enyidia seated between her son Mazi James Ogbonnaya Nwosu and his wife', caption: 'Mama with Mazi James Ogbonnaya and his wife' },
  { src: mamaFelixWife, alt: 'Mama Enyidia seated between her son Pastor Felix Ibeabuchi Nwosu and his wife', caption: 'Mama with Pastor Felix and his wife' },
  { src: mamaFelixFamily, alt: 'Mama Enyidia seated with Pastor Felix, his wife and their young son', caption: 'Mama with Pastor Felix, his wife and son' },
  { src: mamaOnyemaechiChioma, alt: 'Mama Enyidia seated between her last son Mazi Onyemaechi Nwosu and her daughter Mrs Mary Chioma Chijioke', caption: 'Mama with Mazi Onyemaechi and Mrs Mary Chioma' },
  { src: mamaFidelisNnennaya, alt: 'Mama Enyidia seated with her eldest son Mazi Fidelis and eldest daughter Mrs Juliana Nnennaya', caption: 'Mama with Mazi Fidelis and Mrs Juliana Nnennaya' },
  { src: ogonnayaWedding, alt: 'Mama in a brown gele and yellow blouse standing with her daughter Ogonnaya, the groom and an elder at Ogonnaya\'s wedding', caption: 'At Ogonnaya\'s wedding' },
];

// photos added through records/website-details.xlsx (npm run details)
const files = import.meta.glob<{ default: ImageMetadata }>('../assets/photos/records/*.jpg', { eager: true });
const added = (records.photos as { file: string; caption: string; alt: string; era?: string; home: boolean }[])
  .filter((p) => files[`../assets/photos/records/${p.file}`])
  .map((p) => ({ src: files[`../assets/photos/records/${p.file}`].default, alt: p.alt, caption: p.caption, era: p.era, home: p.home }));

export const photos: Photo[] = [...base, ...added];
// home page: the first four portraits plus any marked "Gallery and home page"
export const homePhotos: Photo[] = [...base.slice(0, 4), ...added.filter((p) => p.home)].slice(0, 8);

export const portraits = { blueHeadtie, face, goldGele, whitePlaid, whiteLace, seatedYellow, redGele, pinkLace };
