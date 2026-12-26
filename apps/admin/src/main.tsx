import '@ride/ui/styles.css';
import './admin.css';
import { boot } from '@ride/ui';
import { AdminApp } from './app';

boot('admin', (s) => <AdminApp session={s} />);
