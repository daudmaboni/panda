import '@ride/ui/styles.css';
import { boot } from '@ride/ui';
import { DriverApp } from './app';

boot('driver', (s) => <DriverApp session={s} />);
