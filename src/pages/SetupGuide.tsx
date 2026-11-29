import guide from '../../docs/SETUP_GUIDE.md?raw';
import { Markdown } from '../components/ui';

export default function SetupGuide() {
  return (
    <div className="card mx-auto max-w-4xl p-6">
      <Markdown text={guide} />
    </div>
  );
}
