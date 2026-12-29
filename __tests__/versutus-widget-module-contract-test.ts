declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
  existsSync(path: string): boolean;
};

function path(...parts: string[]): string {
  return [__dirname, '..', ...parts].join(SEP);
}

function readSource(...parts: string[]): string {
  return nodeFs.readFileSync(path(...parts), 'utf8').replace(/\r\n/g, '\n');
}

describe('the Android widget module', () => {
  test('registers an Android-only Expo module named VersutusWidget', () => {
    const config = JSON.parse(readSource('modules', 'versutus-widget', 'expo-module.config.json'));
    expect(config.platforms).toEqual(['android']);
    expect(config.android.modules).toEqual(['com.versutus.widget.VersutusWidgetModule']);
    expect(readSource('modules', 'versutus-widget', 'src', 'VersutusWidgetModule.ts')).toContain(
      "requireNativeModule<VersutusWidgetNativeModule>('VersutusWidget')",
    );
  });

  test('declares a non-exported-by-default Glance receiver with its provider info', () => {
    const manifest = readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'AndroidManifest.xml');
    expect(manifest).toContain('android:name="com.versutus.widget.VersutusStatusReceiver"');
    expect(manifest).toContain('android.appwidget.action.APPWIDGET_UPDATE');
    expect(manifest).toContain('android:resource="@xml/versutus_status_widget_info"');
  });

  test('the provider info paints a preview and resizes both ways', () => {
    const info = readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'res', 'xml', 'versutus_status_widget_info.xml');
    expect(info).toContain('android:previewLayout="@layout/versutus_status_widget_preview"');
    expect(info).toContain('android:resizeMode="horizontal|vertical"');
    expect(info).toContain('android:targetCellWidth="4"');
  });

  test('uses the stable Glance release the plan pins', () => {
    const gradle = readSource('modules', 'versutus-widget', 'android', 'build.gradle');
    expect(gradle).toContain("androidx.glance:glance-appwidget:1.2.0'");
    expect(gradle).toContain("androidx.glance:glance-material3:1.2.0'");
    expect(gradle).toContain("apply plugin: 'org.jetbrains.kotlin.plugin.compose'");
  });
});

describe('the Android widget renders and updates honestly', () => {
  const kotlin = (file: string) =>
    readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'java', 'com', 'versutus', 'widget', file);

  test('the card paints a themed background with launcher corners and opens the app', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('.background(GlanceTheme.colors.widgetBackground)');
    expect(widget).toContain('.cornerRadius(android.R.dimen.system_app_widget_background_radius)');
    expect(widget).toContain('actionStartActivity(openAppIntent(context, "versutus://chat"))');
    expect(widget).toContain('SizeMode.Responsive(');
  });

  test('the tiny card shows Stale before returning and keeps its connection dot', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    const tiny = widget.slice(widget.indexOf('if (variant == WidgetVariant.TINY) {'), widget.indexOf('    return'));
    expect(tiny).toContain('Dot(payload.connected)');
    expect(tiny).toContain('text = if (stale) "Stale" else payload.status');
    expect(tiny).toContain('fontSize = 10.sp');
    expect(widget).toContain('.padding(if (variant == WidgetVariant.TINY) 4.dp else 14.dp)');
  });

  test('a payload is validated before it is stored, and every placed widget is redrawn', () => {
    const module = kotlin('VersutusWidgetModule.kt');
    expect(module).toContain('Name("VersutusWidget")');
    const parseAt = module.indexOf('WidgetPayload.parse(json)');
    const writeAt = module.indexOf('WidgetPayloadStore.write(context, json)');
    expect(parseAt).toBeGreaterThan(-1);
    expect(writeAt).toBeGreaterThan(parseAt);
    expect(module).toContain('VersutusStatusWidget().updateAll(context)');
  });
});

describe('M1: looks native on any wallpaper', () => {
  const kotlin = (file: string) =>
    readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'java', 'com', 'versutus', 'widget', file);

  test('below Android 12 the card falls back to opaque brand colours', () => {
    const colors = kotlin('WidgetColors.kt');
    expect(colors).toContain('darkColorScheme(');
    expect(colors).toContain('Color(0xFF08080A)');
    expect(colors).toContain('lightColorScheme(');
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('Build.VERSION.SDK_INT >= 31');
    expect(widget).toContain('WidgetColors.colors');
  });

  test('the spoken summary uses the rendered variant, pin and shared freshness facts', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('widgetDescription(parsed, variant, pinned, stamp, stale)');
    expect(widget).toContain('Lines(parsed.payload, variant, pinned, stamp, stale)');
    expect(widget).toContain('.semantics { contentDescription = description }');
    expect(widget.match(/System\.currentTimeMillis\(\)/g)).toHaveLength(1);
  });

  test('the card reads as one sentence to TalkBack', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('contentDescription');
    expect(widget).toContain('"Versutus: ');
    expect(widget).toContain('.semantics');
  });
});

describe('M2: actions that respect the app safety rules', () => {
  const kotlin = (file: string) =>
    readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'java', 'com', 'versutus', 'widget', file);

  test('nothing in the widget runs a callback that could decide an approval', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).not.toContain('actionRunCallback');
    expect(widget).not.toContain('sendBroadcast');
  });

  test('an approval offers a Decide row that only opens the app', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('Decide in Versutus');
    expect(widget).toContain('actionStartActivity(openAppIntent(context, "versutus://chat"))');
  });
});

describe('M3: fresh while the app is closed', () => {
  const kotlin = (file: string) =>
    readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'java', 'com', 'versutus', 'widget', file);

  test('a periodic worker redraws every widget with no network constraint', () => {
    const worker = kotlin('WidgetRefreshWorker.kt');
    expect(worker).toContain('VersutusStatusWidget().updateAll(');
    expect(worker).toContain('NetworkType');
    expect(worker).not.toContain('NetworkType.CONNECTED');
  });

  test('the module enqueues the refresh with KEEP when a payload is stored', () => {
    const module = kotlin('VersutusWidgetModule.kt');
    expect(module).toContain('WidgetRefreshPolicy.enqueue(');
    const parseAt = module.indexOf('WidgetPayloadStore.write(context, json)');
    const enqueueAt = module.indexOf('WidgetRefreshPolicy.enqueue(');
    expect(parseAt).toBeGreaterThan(-1);
    expect(enqueueAt).toBeGreaterThan(parseAt);
  });
});

describe('M4: configurable per instance', () => {
  const kotlin = (file: string) =>
    readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'java', 'com', 'versutus', 'widget', file);

  test('the provider info offers reconfiguration and an optional configure flow', () => {
    const info = readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'res', 'xml', 'versutus_status_widget_info.xml');
    expect(info).toContain('android:widgetFeatures="reconfigurable|configuration_optional"');
  });

  test('the receiver names the configure activity, and it is declared', () => {
    const manifest = readSource('modules', 'versutus-widget', 'android', 'src', 'main', 'AndroidManifest.xml');
    expect(manifest).toContain('android:configure="com.versutus.widget.WidgetConfigureActivity"');
    expect(manifest).toContain('android:name="com.versutus.widget.WidgetConfigureActivity"');
    expect(manifest).toContain('android.appwidget.action.APPWIDGET_CONFIGURE');
  });

  test('an unavailable pinned Bot opens Versutus instead of a fabricated Bot Chat', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('WidgetConfigState.selection(pinned, payload.bots, payload.configBots)');
    expect(widget).not.toContain('WidgetBot(pinned, pinned)');
    expect(widget).toContain('if (!payload.redact && selection.unavailable)');
    expect(widget).toContain('Line("Bot unavailable", bold = true)');
    expect(widget).toContain('Line("Open Versutus")');
    const recovery = widget.slice(widget.indexOf('private fun UnavailableBotRow()'), widget.indexOf('/** The approval'));
    expect(recovery).toContain('actionStartActivity(openAppIntent(context, "versutus://chat"))');
    expect(recovery).not.toContain('botChatUri');
  });

  test('configuration offers the full Roster in a scrollable list', () => {
    const activity = kotlin('WidgetConfigureActivity.kt');
    expect(activity).toContain('for (bot in parsed.payload.configBots)');
    expect(activity).toContain('if (parsed is WidgetPayload.Parsed.Ok && !parsed.payload.redact)');
    expect(activity).toContain('setContentView(ScrollView(this).apply { addView(root) })');
  });

  test('choosing a Bot saves off the UI thread and cancels when the activity is destroyed', () => {
    const activity = kotlin('WidgetConfigureActivity.kt');
    expect(activity).not.toContain('runBlocking');
    expect(activity).toContain('private val scope = MainScope()');
    expect(activity).toMatch(/override fun onDestroy\(\)\s*\{\s*scope\.cancel\(\)\s*super\.onDestroy\(\)/);
    expect(activity).toContain('scope.launch {');
    expect(activity).toContain('withContext(Dispatchers.IO) {');
    const save = activity.slice(activity.indexOf('private fun choose('));
    expect(save.indexOf('withContext(Dispatchers.IO)')).toBeLessThan(save.indexOf('updateAppWidgetState('));
    expect(save.indexOf('updateAppWidgetState(')).toBeLessThan(save.indexOf('VersutusStatusWidget().updateAll('));
    expect(save).toMatch(/updateAll\(this@WidgetConfigureActivity\)\s*\}\s*setResult\(RESULT_OK, Intent\(\)\.putExtra\(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId\)\)\s*finish\(\)/);
  });

  test('a pending choice cannot be overwritten and a failed save stays retryable', () => {
    const activity = kotlin('WidgetConfigureActivity.kt');
    expect(activity).toContain('setResult(RESULT_CANCELED)');
    expect(activity).toContain('if (saving) return');
    expect(activity).toMatch(/saving = true\s*scope\.launch/);
    expect(activity).toMatch(/catch \(error: CancellationException\)\s*\{\s*throw error/);
    expect(activity).toMatch(/catch \(error: Exception\)\s*\{\s*Toast\.makeText/);
    expect(activity).toContain('Could not save this widget. Choose a Bot again to retry.');
    expect(activity).toMatch(/finally\s*\{\s*saving = false/);
  });

  test('the card reads the per-instance pin and the activity stores it as Glance state', () => {
    const widget = kotlin('VersutusStatusWidget.kt');
    expect(widget).toContain('currentState<Preferences>()');
    expect(widget).toContain('WidgetConfigState.BOT_KEY');
    const activity = kotlin('WidgetConfigureActivity.kt');
    expect(activity).toContain('updateAppWidgetState');
    expect(activity).toContain('PreferencesGlanceStateDefinition');
  });
});

describe('the Plans card (FUTURE-ITEMS item 6)', () => {
  const main = (...parts: string[]) => readSource('modules', 'versutus-widget', 'android', 'src', 'main', ...parts);

  test('is its own home screen widget, with its provider info and preview', () => {
    const manifest = main('AndroidManifest.xml');
    expect(manifest).toContain('android:name="com.versutus.widget.VersutusPlansReceiver"');
    expect(manifest).toContain('android:resource="@xml/versutus_plans_widget_info"');
    const info = main('res', 'xml', 'versutus_plans_widget_info.xml');
    expect(info).toContain('android:previewLayout="@layout/versutus_plans_widget_preview"');
    expect(main('res', 'values', 'strings.xml')).toContain('name="versutus_plans_widget_name"');
  });

  test('is redrawn with every write, clear and timed redraw the status card gets', () => {
    const module = main('java', 'com', 'versutus', 'widget', 'VersutusWidgetModule.kt');
    expect(module.match(/VersutusPlansWidget\(\)\.updateAll\(context\)/g)).toHaveLength(2);
    expect(main('java', 'com', 'versutus', 'widget', 'WidgetRefreshWorker.kt')).toContain('VersutusPlansWidget().updateAll(applicationContext)');
  });

  test('opens the Usage page through the app router and decides nothing itself', () => {
    const widget = main('java', 'com', 'versutus', 'widget', 'VersutusPlansWidget.kt');
    expect(widget).toContain('"versutus://usage"');
    expect(widget).toContain('.semantics { contentDescription = ');
    expect(widget).not.toContain('actionRunCallback');
    expect(nodeFs.existsSync(path('src', 'app', 'usage', 'index.tsx'))).toBe(true);
  });
});
