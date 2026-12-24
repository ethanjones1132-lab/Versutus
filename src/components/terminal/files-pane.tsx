import { useCallback, useEffect, useImperativeHandle, useState, useRef, type ReactNode, type Ref } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { visibleEntries, noteRecentFile, forgetRecentFile } from '@/lib/files/recents';
import type {RunFolder} from '@/lib/terminal/typed-command';
import { useDiscardGuard } from '@/components/tools/use-discard-guard';
import { CodeBlock } from '@/components/chat/markdown/code-block';
import { ChipRow, ChoiceChip, field, SHEET_PAD } from '@/components/tools/tool-controls';
import { EmptyState, ErrorCard, Icon, Text, TextField } from '@/components/ui';
import type { IconName } from '@/components/ui/Icon';
import { FontFamily, Palette, Spacing } from '@/constants/tokens';
import { since } from '@/lib/tools/buttons';
import {
  FilesRequestError,
  formatSize,
  joinPath,
  languageFor,
  listFolder,
  listWorkspaceRoots,
  parentPath,
  readWorkspaceFile,
  saveWorkspaceFile,
  type FileLocation,
  type FileRead,
  type FolderListing,
  type WorkspaceEnvironment,
} from '@/lib/files/client';

type GatewayFetch = (path: string, init?: RequestInit) => Promise<Response>;

const NO_FOLDERS:RunFolder[]=[];
type OpenFile = { location: FileLocation; file: FileRead; draft: string | null; saving: boolean; conflict: boolean };

/**
 * The agents' folders on the PC: browse, read, and edit text files. Every save
 * names the version it edited, so a file the agent changed meanwhile is never
 * overwritten; the phone offers to reload it instead.
 */
export type FilesPaneHandle = {
  /** Android Back: the editor goes to the list, asking about unsaved changes; the list runs `close`. */
  back: (close: () => void) => void;
};

export function FilesPane({gatewayFetch,connected,scope,start,newFile,mine=NO_FOLDERS,ref,onClose,tone=Palette.accent}:{
  gatewayFetch:GatewayFetch;connected:boolean;scope?:string;start?:FileLocation;newFile?:boolean;mine?:RunFolder[];
  ref?:Ref<FilesPaneHandle>;
  /** Leaves the page, from the list's way back. */
  onClose?:()=>void;
  /** The front Bot's colour, for the place chosen. */
  tone?:string
}) {
  const [environments, setEnvironments] = useState<WorkspaceEnvironment[] | null>(null);
  const [filter,search]=useState('');
  const generation=useRef(0);
  const [initial]=useState(start);
  const didOpen=useRef(false);
  // `mine` is rebuilt on each Tools render; only its contents should re-read
  // the roots, not every parent re-render.
  const mineKey=JSON.stringify((mine??NO_FOLDERS).map(f=>[f.environmentId,f.root,f.label,f.path]));
  const note=useCallback((location:FileLocation)=>{
    if(!scope)return;
    const env=environments?.find(item=>item.environmentId===location.environmentId);
    const folder=parentPath(location.path)||env?.roots.find(r=>r.index===location.root)?.name||'PC';
    void noteRecentFile(scope,{location,name:location.path.split('/').pop()!,folder,at:Date.now()});
  },[scope,environments]);

  const [place, setPlace] = useState<{ environmentId: string; root: number } | null>(null);
  const [folder, setFolder] = useState('');
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [open, setOpen] = useState<OpenFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState<string | null>(newFile?'':null);
  const guard = useDiscardGuard(!!open && open.file.kind === 'text' && open.draft !== null && open.draft !== open.file.text);
  const toList = () => setOpen(null);
  // Offline there is no list to go back to, so Back leaves the page.
  useImperativeHandle(ref, () => ({ back: (close) => (open && connected ? guard.leave(toList) : guard.leave(close)) }));
  const toTools = onClose && <RoundBack label="Back to Tools" onPress={() => guard.leave(onClose)} />;

  useEffect(() => {
    if (!connected) return;
    let current = true;
    void listWorkspaceRoots(gatewayFetch).then((found) => {
      if (!current) return;
      const mineList=(JSON.parse(mineKey) as [string,number,string,string][])
        .map(([environmentId,,label,path])=>({environmentId,label,roots:[{index:0,name:label,path}]}));
      const all=[...mineList,...found];
      setEnvironments(all);
      if(initial) {setPlace(existing=>existing??{environmentId:initial.environmentId,root:initial.root});return;}
      const first = all[0];
      if (first && first.roots[0]) setPlace((existing) => existing ?? { environmentId: first.environmentId, root: first.roots[0].index });
    }).catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => { current = false; };
  }, [connected, gatewayFetch, mineKey, initial]);

  const loadFolder = useCallback(async (target: { environmentId: string; root: number }, path: string) => {
    const request=++generation.current;
    search('');setListing(null);setLoading(true);
    setError(null);
    try {
      const result=await listFolder(gatewayFetch,{...target,path});
      if(request!==generation.current)return;
      setListing(result);
      setFolder(path);
    } catch (cause) {
      if(request!==generation.current)return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if(request===generation.current)setLoading(false);
    }
  }, [gatewayFetch]);

  useEffect(() => {
    // Loading a folder is what this effect is for: it sets state when the read lands.
    if (place) void loadFolder(place, initial && !didOpen.current ? parentPath(initial.path) : '');
  }, [loadFolder, place, initial]);

  const openFile = useCallback(async (location: FileLocation) => {
    setError(null);
    try {
      const file = await readWorkspaceFile(gatewayFetch, location);
      note(location);
      setOpen({ location, file, draft: null, saving: false, conflict: false });
    } catch (cause) {
      if(scope && cause instanceof FilesRequestError && cause.status===404){
        void forgetRecentFile(scope,location);
        setError('That file is no longer there.');
      }else setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [gatewayFetch,note,scope]);
  useEffect(()=>{
    if(!initial||!place||didOpen.current)return;
    didOpen.current=true;
    void Promise.resolve().then(()=>openFile(initial));
  },[initial,place,openFile]);

  const save = useCallback(async () => {
    if (!open || open.draft === null || open.file.kind !== 'text') return;
    setOpen({ ...open, saving: true });
    try {
      const saved = await saveWorkspaceFile(gatewayFetch, open.location, open.draft, open.file.etag);
      note(open.location);
      setOpen({ ...open, file: { ...open.file, ...saved, text: open.draft }, draft: null, saving: false, conflict: false });
    } catch (cause) {
      const conflict = cause instanceof FilesRequestError && cause.code === 'conflict';
      setOpen({ ...open, saving: false, conflict });
      if (!conflict) setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [gatewayFetch, open,note]);

  const createFile = useCallback(async () => {
    if (!place || !newName?.trim()) return;
    if(/[\\/]/.test(newName)||['.','..'].includes(newName.trim())){setError('Enter a file name without a path.');return;}
    const location = { ...place, path: joinPath(folder, newName.trim()) };
    try {
      await saveWorkspaceFile(gatewayFetch, location, '', null);
      setNewName(null);
      await loadFolder(place, folder);
      await openFile(location);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [folder, gatewayFetch, loadFolder, newName, openFile, place]);

  if (!connected) {
    return (
      <View style={styles.page}>
        <Header title="Files" back={toTools} />
        <EmptyState icon={{ ios: 'folder', android: 'folder', web: 'folder' }} title="Connect to your PC to see its files" />
        {guard.sheet}
      </View>
    );
  }
  if (environments && environments.length === 0) {
    return (
      <View style={styles.page}>
        <Header title="Files" back={toTools} />
        <EmptyState
          icon={{ ios: 'folder', android: 'folder', web: 'folder' }}
          title="No agent folders yet"
          description="Add a CLI environment on the PC and its workspace folders show up here."
        />
      </View>
    );
  }

  if (open) {
    const { file } = open;
    const editing = open.draft !== null;
    return (
      <View style={styles.page}>
        <Header title={file.path.split('/').pop() ?? file.path} back={<RoundBack label="Back" onPress={() => guard.leave(toList)} />}>
          {file.kind === 'text' && !editing ? <Pill label="Edit" onPress={() => setOpen({ ...open, draft: file.text })} /> : null}
          {file.kind === 'text' && editing ? (
            <Pill label={open.saving ? 'Saving…' : 'Save'} disabled={open.saving} onPress={() => void save()} />
          ) : null}
        </Header>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text color="secondary" style={styles.path}>
            {file.kind === 'text' && !editing ? `${file.path} · ${formatSize(file.size)} · read from the PC` : file.path}
          </Text>
          {file.kind === 'binary' ? <Text color="secondary">{`This file isn't text (${formatSize(file.size)}), so it can't be shown here.`}</Text> : null}
          {file.kind === 'too_large' ? <Text color="secondary">{`This file is ${formatSize(file.size)}. Files over 1 MB open on the PC only.`}</Text> : null}
          {open.conflict ? (
            <ErrorCard
              title="The file changed on the PC"
              cause="Something else saved it after you opened it, so your edit wasn't saved."
              next="Reload to see the new version. Copy your edit first if you want to keep it."
              retryLabel="Reload"
              onRetry={() => void openFile(open.location)}
            />
          ) : null}
          {file.kind === 'text' && !editing ? <CodeBlock code={file.text || ' '} language={languageFor(file.path)} /> : null}
          {file.kind === 'text' && editing ? (
            <>
              <View style={styles.start}>
                <Pill label="Discard" onPress={() => setOpen({ ...open, draft: null, conflict: false })} />
              </View>
              <TextField
                value={open.draft ?? ''}
                onChangeText={(text) => setOpen({ ...open, draft: text })}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={`Edit ${file.path}`}
                style={styles.editor}
              />
            </>
          ) : null}
          {error ? <ErrorCard title="Couldn't save" cause={error} /> : null}
          {guard.sheet}
        </ScrollView>
      </View>
    );
  }

  const rows = visibleEntries(listing?.entries ?? [], filter);
  return (
    <View style={styles.page}>
      <Header title="Files" back={toTools}>
        <Pill label="New file" onPress={() => setNewName('')} />
      </Header>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {environments && environments.length > 0 ? (
          <ChipRow radios>
            {environments.flatMap((environment) => environment.roots.map((root) => (
              <ChoiceChip
                key={`${environment.environmentId}:${root.index}`}
                role="radio"
                tone={tone}
                label={environment.roots.length > 1 ? `${environment.label}: ${root.name}` : environment.label}
                selected={place?.environmentId === environment.environmentId && place.root === root.index}
                onPress={() => setPlace({ environmentId: environment.environmentId, root: root.index })}
              />
            )))}
          </ChipRow>
        ) : null}
        <View style={styles.row}>
          {folder ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Up"
              onPress={() => place && void loadFolder(place, parentPath(folder))}
              style={styles.up}
            >
              <Icon name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }} size={18} color="textSecondary" />
            </Pressable>
          ) : null}
          <Text color="secondary" numberOfLines={1} style={[styles.path, styles.grow]}>{folder ? `/${folder}` : '/'}</Text>
        </View>
        {newName !== null ? (
          <View style={styles.newFile}>
            <TextField
              value={newName}
              onChangeText={setNewName}
              placeholder="name.txt"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="New file name"
              style={[field, styles.newName]}
              onSubmitEditing={() => void createFile()}
            />
            <Pill label="Create" disabled={loading || !listing || !newName.trim()} onPress={() => void createFile()} />
            <Pill label="Cancel" onPress={() => setNewName(null)} />
          </View>
        ) : null}
        {error ? <ErrorCard title="Couldn't open that" cause={error} /> : null}
        {loading && !listing ? <Text color="tertiary">Loading…</Text> : null}
        {listing?.entries.length === 0 ? <Text color="secondary">This folder is empty.</Text> : null}
        <View style={styles.search}>
          <TextField value={filter} onChangeText={search} placeholder="Filter this folder" accessibilityLabel="Filter this folder" autoCapitalize="none" style={[field, styles.searchField]} />
          <View pointerEvents="none" style={styles.searchIcon}>
            <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={17} color="textSecondary" />
          </View>
        </View>
        {!!listing && !!filter && !rows.length && <Text color="secondary">Nothing matches.</Text>}
        <View>
          {rows.map((entry, index) => {
            const openable = place && (entry.type === 'folder' || entry.type === 'file');
            const detail = entry.type === 'file'
              ? [formatSize(entry.size), shortDate(entry.modifiedAt)].filter(Boolean).join(' · ')
              : entry.type === 'folder' ? '' : entry.type === 'link_outside' ? 'Link outside this folder' : 'Not a regular file';
            return (
              <Pressable
                key={entry.name}
                accessibilityRole="button"
                accessibilityLabel={entry.type === 'folder' ? `${entry.name}, folder` : entry.name}
                accessibilityState={{ disabled: !openable }}
                disabled={!openable}
                onPress={openable ? () => {
                  const path = joinPath(folder, entry.name);
                  if (entry.type === 'folder') void loadFolder(place, path);
                  else void openFile({ ...place, path });
                } : undefined}
              >
                <View style={styles.entry}>
                  <View style={styles.tile}>
                    <Icon name={entry.type === 'folder' ? FOLDER : FILE} size={19} color="textSecondary" />
                  </View>
                  <View style={[styles.words, index < rows.length - 1 && styles.line]}>
                    <Text numberOfLines={1} style={styles.name}>{entry.name}</Text>
                    {detail ? <Text variant="caption" color="secondary">{detail}</Text> : null}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
        {listing?.truncated ? <Text variant="caption" color="tertiary">Only the first 2,000 entries are shown.</Text> : null}
      </ScrollView>
    </View>
  );
}

const FOLDER: IconName = { ios: 'folder', android: 'folder', web: 'folder' };
const FILE: IconName = { ios: 'doc', android: 'description', web: 'description' };
const shortDate = (at: string | null) => {
  const when = at ? Date.parse(at) : NaN;
  return Number.isFinite(when) ? since(when) : '';
};

function Header({ title, back, children }: { title: string; back?: ReactNode; children?: ReactNode }) {
  return (
    <View style={styles.header}>
      {back}
      <View accessible accessibilityRole="header" style={styles.grow}>
        <Text variant="title" numberOfLines={1} style={styles.title}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

function RoundBack({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.back}>
      <View style={styles.backCircle}>
        <Icon name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }} size={18} color="textSecondary" />
      </View>
    </Pressable>
  );
}

/** A quiet 40 high control whose target reaches 44. */
function Pill({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={{ top: 2, bottom: 2 }}
      onPress={onPress}
      style={[styles.pill, disabled && styles.off]}
    >
      <Text style={styles.pillLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SHEET_PAD },
  back: { width: 44, height: 44, marginLeft: -8, alignItems: 'center', justifyContent: 'center' },
  backCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff0f' },
  title: { fontSize: 26, lineHeight: 32 },
  pill: { minHeight: 40, minWidth: 44, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff0f' },
  pillLabel: { fontFamily: FontFamily.sansSemiBold, fontSize: 14.5, lineHeight: 20 },
  off: { opacity: 0.4 },
  content: { gap: Spacing.two, paddingHorizontal: SHEET_PAD, paddingBottom: Spacing.six },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  grow: { flex: 1 },
  start: { alignItems: 'flex-start' },
  path: { fontSize: 13.5, lineHeight: 19 },
  up: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  newFile: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  newName: { flexGrow: 1, flexBasis: 140, minWidth: 0 },
  search: { justifyContent: 'center' },
  searchField: { paddingLeft: 40 },
  searchIcon: { position: 'absolute', left: 14 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tile: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff0f' },
  words: { flex: 1, minHeight: 56, justifyContent: 'center' },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#ffffff1f' },
  name: { fontSize: 15.5, lineHeight: 21 },
  editor: { minHeight: 320, borderRadius: 16, borderWidth: 0, backgroundColor: '#ffffff0f', fontFamily: FontFamily.mono, fontSize: 13, textAlignVertical: 'top' },
});
