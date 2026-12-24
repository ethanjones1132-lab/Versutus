import { useCallback, useEffect, useImperativeHandle, useState, useRef, type Ref } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { visibleEntries, noteRecentFile, forgetRecentFile } from '@/lib/files/recents';
import type {RunFolder} from '@/lib/terminal/typed-command';
import { useDiscardGuard } from '@/components/tools/use-discard-guard';
import { CodeBlock } from '@/components/chat/markdown/code-block';
import { Button, Chip, EmptyState, ErrorCard, ListRow, Text, TextField } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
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
  /** Android Back: the editor goes to the list; the list runs `close`. */
  back: (close: () => void) => void;
  /** Leave altogether. Both ask first about unsaved changes. */
  close: (close: () => void) => void;
};

export function FilesPane({gatewayFetch,connected,scope,start,newFile,mine=NO_FOLDERS,ref}:{
  gatewayFetch:GatewayFetch;connected:boolean;scope?:string;start?:FileLocation;newFile?:boolean;mine?:RunFolder[];
  ref?:Ref<FilesPaneHandle>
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
  useImperativeHandle(ref, () => ({
    back: (close) => (open ? guard.leave(toList) : close()),
    close: (close) => guard.leave(close),
  }));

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
    return <EmptyState icon={{ ios: 'folder', android: 'folder', web: 'folder' }} title="Connect to your PC to see its files" />;
  }
  if (environments && environments.length === 0) {
    return (
      <EmptyState
        icon={{ ios: 'folder', android: 'folder', web: 'folder' }}
        title="No agent folders yet"
        description="Add a CLI environment on the PC and its workspace folders show up here."
      />
    );
  }

  if (open) {
    const { file } = open;
    const editing = open.draft !== null;
    return (
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          <Button label="Back" variant="ghost" size="sm" onPress={() => guard.leave(toList)} />
          <Text variant="headline" numberOfLines={1} style={styles.grow}>{file.path}</Text>
        </View>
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
        {file.kind === 'text' && !editing ? (
          <>
            <View style={styles.row}>
              <Text variant="caption" color="tertiary" style={styles.grow}>{`${formatSize(file.size)} · read from the PC`}</Text>
              <Button label="Edit" size="sm" onPress={() => setOpen({ ...open, draft: file.text })} />
            </View>
            <CodeBlock code={file.text || ' '} language={languageFor(file.path)} />
          </>
        ) : null}
        {file.kind === 'text' && editing ? (
          <>
            <View style={styles.row}>
              <Button label="Discard" variant="ghost" size="sm" onPress={() => setOpen({ ...open, draft: null, conflict: false })} />
              <View style={styles.grow} />
              <Button label={open.saving ? 'Saving…' : 'Save'} size="sm" disabled={open.saving} onPress={() => void save()} />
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
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {environments && environments.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {environments.flatMap((environment) => environment.roots.map((root) => (
            <Chip
              key={`${environment.environmentId}:${root.index}`}
              label={environment.roots.length > 1 ? `${environment.label}: ${root.name}` : environment.label}
              selected={place?.environmentId === environment.environmentId && place.root === root.index}
              onPress={() => setPlace({ environmentId: environment.environmentId, root: root.index })}
            />
          )))}
        </ScrollView>
      ) : null}
      <View style={styles.row}>
        <Button
          label="Up"
          variant="ghost"
          size="sm"
          disabled={!folder}
          onPress={() => place && void loadFolder(place, parentPath(folder))}
        />
        <Text variant="caption" color="secondary" numberOfLines={1} style={styles.grow}>{folder ? `/${folder}` : '/'}</Text>
        <Button label="New file" variant="secondary" size="sm" onPress={() => setNewName('')} />
      </View>
      {newName !== null ? (
        <View style={styles.row}>
          <TextField
            value={newName}
            onChangeText={setNewName}
            placeholder="name.txt"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="New file name"
            style={styles.grow}
            onSubmitEditing={() => void createFile()}
          />
          <Button label="Create" size="sm" disabled={loading||!listing||!newName.trim()} onPress={() => void createFile()} />
          <Button label="Cancel" variant="ghost" size="sm" onPress={() => setNewName(null)} />
        </View>
      ) : null}
      {error ? <ErrorCard title="Couldn't open that" cause={error} /> : null}
      {loading && !listing ? <Text color="tertiary">Loading…</Text> : null}
      {listing?.entries.length === 0 ? <Text color="secondary">This folder is empty.</Text> : null}
      <TextField value={filter} onChangeText={search} placeholder="Filter this folder" accessibilityLabel="Filter this folder" autoCapitalize="none"/>
      {!!listing&&!!filter&&!visibleEntries(listing.entries,filter).length&&<Text color="secondary">Nothing matches.</Text>}
      {visibleEntries(listing?.entries??[],filter).map((entry) => (
        <ListRow
          key={entry.name}
          title={entry.name}
          subtitle={entry.type === 'folder' ? 'Folder' : entry.type === 'link_outside' ? 'Link outside this folder' : entry.type === 'file' ? formatSize(entry.size) : 'Not a regular file'}
          onPress={place && (entry.type === 'folder' || entry.type === 'file') ? () => {
            const path = joinPath(folder, entry.name);
            if (entry.type === 'folder') void loadFolder(place, path);
            else void openFile({ ...place, path });
          } : undefined}
        />
      ))}
      {listing?.truncated ? <Text variant="caption" color="tertiary">Only the first 2,000 entries are shown.</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.two, padding: Spacing.four, paddingBottom: Spacing.six },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  grow: { flex: 1 },
  chips: { gap: Spacing.two },
  editor: { minHeight: 320, fontFamily: FontFamily.mono, fontSize: 13, textAlignVertical: 'top' },
});
