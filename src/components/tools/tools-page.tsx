import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect } from 'react';
import { ScrollView, Platform, Modal, View } from 'react-native';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { AppHeader, Screen, Text, Button } from '@/components/ui';
import { TerminalCard, connectionLine, type Origin } from './terminal-card';
import { TerminalFull } from './terminal-full';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';
import { FilesPane } from '@/components/terminal/files-pane';
import { useGateway } from '@/context/gateway-provider';
import { useHeaderScrolled } from '@/hooks/use-header-scrolled';
import { useTokens } from '@/hooks/use-tokens';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { describeShellUnavailable, resolveShellSupport } from '@/lib/terminal/shell-support';

export function ToolsPage() {
  const {activeGateway} = useGateway();
  return <Workbench key={activeGateway?.id} />;
}

function Workbench() {
  const router = useRouter();
  const focused = useIsFocused();
  const {open} = useLocalSearchParams<{open?:string}>();
  const { activeGateway, status, settings, retryAutoConnect, capabilitySnapshot, gatewayFetch } = useGateway();
  const tokens = useTokens();
  const ambient = useAmbientParallaxScroll();
  const { scrolled, onScroll } = useHeaderScrolled(ambient.onScroll);
  const hold = useStageHold(focused);
  const [from, setFrom] = useState<Origin>();
  const [files, showFiles] = useState(false);
  const support = resolveShellSupport(capabilitySnapshot);
  const connected = status === 'connected';
  useEffect(()=>{
    if (focused && open === 'terminal' && connected && support === 'ready') {
      router.setParams({open:undefined});
      requestAnimationFrame(()=>setFrom({x:20,y:126,width:300,height:190}));
    }
  },[focused,open,connected,support,router]);
  if (!activeGateway) {
    return (
      <Screen>
        <ChatEmptyState
          title="Tools"
          description="Connect to your PC to use its tools."
          onConnect={() => void retryAutoConnect()}
          onGateways={() => router.push('/gateway/setup')}
        />
        <TabBar active="tools" />
      </Screen>
    );
  }
  const name = settings.pcName || activeGateway.name;
  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <AppHeader variant="page" title="Tools" inset={20} leading={<DrawerMenuButton />} scrolled={scrolled}
        status={<View style={{flexDirection:'row',gap:8,alignItems:'center'}}>
          <View style={{width:7,height:7,borderRadius:4,backgroundColor:connected?'#63d7a6':tokens.statusDisconnected}} />
          <Text color="secondary" numberOfLines={1}>{connectionLine(name,connected)}</Text>
        </View>} />
      <ScrollView {...hold} onScroll={event=>{hold.onScroll();onScroll(event);}} scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingHorizontal:20,paddingTop:10,paddingBottom:48}}>
        {!connected && <Button label="Reconnect" onPress={()=>void retryAutoConnect()} />}
        <TerminalCard onOpen={setFrom} unavailable={!connected ? connectionLine(name,false) : support === 'ready' ? undefined : describeShellUnavailable(support,name).title} />
        <Button label="Browse files" variant="secondary" onPress={()=>showFiles(true)} />
      </ScrollView>
      <TabBar active="tools" />
      {from && <TerminalFull from={from} onClose={()=>setFrom(undefined)} />}
      {files && <Modal visible onRequestClose={()=>showFiles(false)}><Screen>
        <Button label="Back to Tools" onPress={()=>showFiles(false)} />
        <FilesPane gatewayFetch={gatewayFetch} connected={connected} />
      </Screen></Modal>}
    </Screen>
  );
}
