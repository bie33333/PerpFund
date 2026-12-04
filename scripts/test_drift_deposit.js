// Direct probe of the deployed Drift program: create a user with our wallet as
// authority and call deposit with hand-built instructions, trying several
// remaining-account layouts.
const fs=require("fs"),path=require("path"),crypto=require("crypto");
const {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram,SYSVAR_RENT_PUBKEY,sendAndConfirmTransaction}=require("@solana/web3.js");
const RPC=process.env.RPC||"http://localhost:8899";
const conn=new Connection(RPC,"confirmed");
const kp=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.HOME,".config/solana/id.json"),"utf8"))));
const DRIFT=new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const STATE=new PublicKey("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");
const USDC_MINT=new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");
const USDC_SPOT_MARKET=new PublicKey("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
const USDC_SPOT_VAULT=new PublicKey("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");
const USDC_ORACLE=new PublicKey("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");
const SOL_ORACLE=new PublicKey("3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz");
const TOKEN=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA=new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const disc=n=>crypto.createHash("sha256").update(`global:${n}`).digest().subarray(0,8);
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b};
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b};
const mk=(k,s,w)=>({pubkey:k,isSigner:s,isWritable:w});
function ix(name,keys,data){return new TransactionInstruction({programId:DRIFT,keys,data:Buffer.concat([disc(name),data])})}
const ata=(mint,owner)=>PublicKey.findProgramAddressSync([owner.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ATA)[0];
const pda=(seeds,pid=DRIFT)=>PublicKey.findProgramAddressSync(seeds,pid)[0];
async function send(tx,label){try{const s=await sendAndConfirmTransaction(conn,tx,[kp],{commitment:"confirmed"});console.log("OK",label,s)}catch(e){console.log("FAIL",label);if(e.logs)console.log(e.logs.filter(l=>l.includes("Program log")||l.includes("failed")).join("\n"));}}
(async()=>{
  const userStats=pda([Buffer.from("user_stats"),kp.publicKey.toBuffer()]);
  const user=pda([Buffer.from("user"),kp.publicKey.toBuffer(),u16(0)]);
  const usdcAta=ata(USDC_MINT,kp.publicKey);
  // ensure ATA
  if(!(await conn.getAccountInfo(usdcAta))){
    await send(new Transaction().add(new TransactionInstruction({programId:ATA,keys:[mk(kp.publicKey,1,1),mk(usdcAta,0,1),mk(kp.publicKey,0,0),mk(USDC_MINT,0,0),mk(SystemProgram.programId,0,0),mk(TOKEN,0,0)],data:Buffer.alloc(0)})),"create ATA");
  }
  const bal = await conn.getBalance(kp.publicKey);
  if (bal < 100000000) { try { await conn.requestAirdrop(kp.publicKey, 1000000000); } catch(e){} }
  const tokenBal = await (async()=>{ const i=await conn.getAccountInfo(usdcAta); return i? i.data.readBigUInt64LE(64): 0n; })();
  if (tokenBal < 5_000_000n) {
    const FAUCET=new PublicKey("V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB");
    const CFG=new PublicKey("A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ");
    const MA=new PublicKey("7GWXZ5esgVjUek9zDapKN5QAXPFLT2E7MafLb1p7zF6U");
    await send(new Transaction().add(new TransactionInstruction({programId:FAUCET,keys:[mk(CFG,0,0),mk(USDC_MINT,0,1),mk(usdcAta,0,1),mk(MA,0,0),mk(TOKEN,0,0)],data:Buffer.concat([disc("mint_to_user"),u64(100_000_000)])})),"faucet mint");
  }
  if(!(await conn.getAccountInfo(userStats))){
    await send(new Transaction().add(ix("initialize_user_stats",[
      mk(userStats,0,1),mk(STATE,0,1),mk(kp.publicKey,0,0),mk(kp.publicKey,1,1),mk(SYSVAR_RENT_PUBKEY,0,0),mk(SystemProgram.programId,0,0)
    ],Buffer.alloc(0))),"initialize_user_stats");
  }
  if(!(await conn.getAccountInfo(user))){
    const name=Buffer.alloc(32); name.write("probe");
    await send(new Transaction().add(ix("initialize_user",[
      mk(user,0,1),mk(userStats,0,1),mk(STATE,0,1),mk(kp.publicKey,0,0),mk(kp.publicKey,1,1),mk(SYSVAR_RENT_PUBKEY,0,0),mk(SystemProgram.programId,0,0)
    ],Buffer.concat([u16(0),name]))),"initialize_user");
  }
  const layouts={
    "spot+oracle+mint":[mk(USDC_SPOT_MARKET,0,1),mk(USDC_ORACLE,0,0),mk(USDC_MINT,0,0)],
    "mint+spot+oracle":[mk(USDC_MINT,0,0),mk(USDC_SPOT_MARKET,0,1),mk(USDC_ORACLE,0,0)],
    "spot+oracle":[mk(USDC_SPOT_MARKET,0,1),mk(USDC_ORACLE,0,0)],
    "oracle+spot+mint":[mk(USDC_ORACLE,0,0),mk(USDC_SPOT_MARKET,0,1),mk(USDC_MINT,0,0)],
  };
  for(const [name,extra] of Object.entries(layouts)){
    const keys=[mk(STATE,0,0),mk(user,0,1),mk(userStats,0,1),mk(kp.publicKey,1,0),mk(USDC_SPOT_VAULT,0,1),mk(usdcAta,0,1),mk(TOKEN,0,0),...extra];
    await send(new Transaction().add(ix("deposit",keys,Buffer.concat([u16(0),u64(1_000_000),Buffer.from([0])]))),"deposit "+name);
  }
})();
