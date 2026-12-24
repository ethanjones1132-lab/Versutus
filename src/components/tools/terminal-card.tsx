import { useRef } from 'react';
import { Platform, Pressable, View, Text, StyleSheet } from 'react-native';
import { FontFamily } from '@/constants/tokens';
import { rowText, runStyle, type ScreenRun } from '@/lib/terminal/screen';
import { useShell } from '@/context/shell-provider';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { useTokens } from '@/hooks/use-tokens';
import { hexAlpha } from '@/lib/stage/composer-light';
import { Icon } from '@/components/ui/Icon';
import { TopLight } from './top-light';
export type Origin = { x:number; y:number; width:number; height:number };
export function previewRows(lines: ScreenRun[][]) {
  return lines.filter(row => rowText(row).trim()).slice(-6);
}
export function connectionLine(name:string, connected:boolean) {
  return (connected ? 'Connected to ' : 'Can’t reach ') + name;
}
export function TerminalCard({ onOpen, unavailable, tone }: {onOpen:(from:Origin)=>void; unavailable?:string; tone?:{from:string;to:string}}) {
  const ref = useRef<View>(null);
  const shell = useShell();
  const tokens = useTokens();
  const lines = previewRows(shell.mode === 'pty' ? shell.screen.lines :
    shell.lines.slice(-50).map(l=>[{t:ansiPlainText(l.text)}]));
  const note = unavailable ?? shell.endedNote ?? (shell.phase === 'live' ? 'Connected' :
    shell.phase === 'waiting' ? 'Tap to return' : shell.phase === 'opening' ? 'Starting…' :
    shell.phase === 'failed' ? 'Tap to reconnect' : 'Tap to open a shell');
  return <Pressable ref={ref} disabled={!!unavailable} accessibilityRole="button"
    accessibilityLabel={'Terminal, '+note} onPress={() => ref.current?.measureInWindow((x,y,width,height)=>onOpen({x,y,width,height}))}
    style={({pressed})=>[styles.card,!!unavailable && styles.shut,{borderTopColor:hexAlpha(tone?.from ?? tokens.accent,.5),opacity:pressed?.83:1}]}>
    <TopLight color={tone?.to ?? tokens.accentDeep} />
    <View style={styles.header}>
      <Text style={styles.title}>Terminal</Text>
      <Text style={styles.note}>{note}</Text>
      {!unavailable && <Icon name={{ios:'arrow.up.left.and.arrow.down.right',android:'open_in_full',web:'open_in_full'}} size={19} color="textSecondary" />}
    </View>
    {!unavailable && <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{height:121,justifyContent:'flex-end'}}>
      {lines.map((line,i)=><Text key={i} style={styles.line} numberOfLines={1} allowFontScaling={false}>
        {line.map((r,j)=><Text key={j} style={runStyle(r,{fg:'#c9ceda',bg:'#08080b'})}>{r.t}</Text>)}
      </Text>)}
      {!lines.length && <Text style={[styles.line,{color:tone?.from ?? tokens.accent}]}>❯ ▍</Text>}
    </View>}
  </Pressable>;
}
const styles = StyleSheet.create({
  card:{backgroundColor:'#08080b',borderRadius:26,borderWidth:1,borderColor:'#ffffff18',paddingHorizontal:18,paddingBottom:16,overflow:'hidden'},
  shut:{paddingBottom:0},
  header:{flexDirection:'row',alignItems:'center',minHeight:50,gap:10},
  title:{fontFamily:FontFamily.sansSemiBold,fontSize:15,color:'#fff'},
  note:{fontFamily:FontFamily.sans,fontSize:14,color:'#b4bac6',flex:1},
  line:{fontFamily:FontFamily.mono,fontSize:12.5,lineHeight:20,color:'#c9ceda',
    // react-native-web clips one line with nowrap, which folds runs of spaces.
    ...(Platform.OS==='web'?({whiteSpace:'pre'} as object):null)},
});
