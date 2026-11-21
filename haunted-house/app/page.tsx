import type { ReactElement } from 'react';
import { HauntedHouse } from '../components/HauntedHouse';
import { ENGINE_URL } from '../lib/env';

export default function Page(): ReactElement {
  return <HauntedHouse engineUrl={ENGINE_URL} />;
}
