#!/usr/bin/env python3
"""Real SMB role probes inside the AD container; stdin parameters, no employee passwords.

Only creates a random temporary identity and uniquely named probe directories.
Never changes an existing user's password or an existing file's ACL/content.
"""
import gc
import json
import secrets
import sys

import ldb
from samba import NTSTATUSError
from samba.auth import system_session
from samba.credentials import Credentials, DONT_USE_KERBEROS, SMB_ENCRYPTION_REQUIRED, SMB_SIGNING_REQUIRED
from samba.param import LoadParm
from samba.samdb import SamDB
from samba.samba3 import param as smb_param
from samba.samba3.libsmb_samba_internal import Conn


def main(parameters):
    lp=LoadParm();lp.load_default()
    smb_lp=smb_param.get_context();smb_lp.load('/etc/samba/smb.conf')
    smb_lp.set('client signing','mandatory');smb_lp.set('client smb encrypt','required')
    db=SamDB(url=lp.private_path('sam.ldb'),session_info=system_session(),lp=lp)
    base=db.domain_dn()
    def find(name):
        rows=db.search(base=base,expression='(sAMAccountName='+ldb.binary_encode(name)+')',attrs=['objectGUID','objectSid','member','objectClass'])
        assert len(rows)==1,'Expected one exact AD account/group'
        return rows[0]
    leaders=parameters['leaders'];leadership=parameters['leadershipGroup'];departments=parameters['departments']
    policy_mode=parameters.get('policyMode','write_no_delete')
    assert policy_mode in ('write_no_delete','owner_modify'),'Unsupported acceptance policy mode'
    group=find(leadership)
    expected={str(find(n).dn).lower() for n in leaders}
    assert {str(n).lower() for n in group.get('member',[])}==expected
    for name in parameters['departmentGroups']:assert b'group' in list(find(name)['objectClass'])
    name='qa_acl_'+secrets.token_hex(6);password='Qa9!'+secrets.token_urlsafe(30)
    peer=('qa_acl_b_'+secrets.token_hex(6)) if policy_mode=='owner_modify' else None
    peer_password=('Qa9!'+secrets.token_urlsafe(30)) if peer else None
    prefix='__assay_acl_probe_'+secrets.token_hex(12)
    assert not db.search(base=base,expression='(sAMAccountName='+name+')',attrs=['objectGUID'])
    if peer:assert not db.search(base=base,expression='(sAMAccountName='+peer+')',attrs=['objectGUID'])
    def make_creds(user,secret):
        c=Credentials();c.guess(smb_lp);c.set_domain(lp.get('workgroup'))
        c.set_username(user);c.set_password(secret);c.set_kerberos_state(DONT_USE_KERBEROS)
        c.set_smb_signing(SMB_SIGNING_REQUIRED);c.set_smb_encryption(SMB_ENCRYPTION_REQUIRED)
        return c
    credentials=make_creds(name,password)
    peer_credentials=make_creds(peer,peer_password) if peer else None
    guid=None;peer_guid=None;created=[];report={}
    def connect(share,creds=credentials):return Conn('127.0.0.1',share,lp=smb_lp,creds=creds)
    def denied(fn, codes=(0xc0000022,)):
        try:fn()
        except NTSTATUSError as error:
            assert error.args[0]&0xffffffff in codes,'Expected SMB denial '+str([hex(c) for c in codes])
        else:raise AssertionError('Ordinary department member received a protected right')
    def handle(c,path,rights,disposition=1):
        return c.create(path,DesiredAccess=rights,ShareAccess=7,CreateDisposition=disposition)
    try:
        db.newuser(name,password,description='Assay temporary SMB permission acceptance; remove after test')
        guid=bytes(find(name)['objectGUID'][0])
        if peer:
            db.newuser(peer,peer_password,description='Assay temporary SMB peer acceptance; remove after test')
            peer_guid=bytes(find(peer)['objectGUID'][0])
        for share in departments:
            try:connect(share)
            except NTSTATUSError as error:
                # A hidden share may conceal admission denial as BAD_NETWORK_NAME.
                # Later successful department probes prove these shares exist.
                assert error.args[0]&0xffffffff in (0xc0000022,0xc00000cc)
            else:raise AssertionError('Unassigned employee was admitted to a department share')
        members=[name]+([peer] if peer else [])
        for group_name in parameters['departmentGroups']:db.add_remove_group_members(group_name,members,add_members_operation=True)
        for share in departments:
            c=connect(share);c.mkdir(prefix);created.append(share)
            path=prefix+'\\probe.txt';payload=b'Assay controlled ACL acceptance\n'
            f=handle(c,path,0x12019f,2)
            try:c.write(f,payload,0);assert c.read(f,0,len(payload))==payload
            finally:c.close(f)
            def change_permissions(conn=c,target=path):
                fh=handle(conn,target,0x40000);conn.close(fh)
            denied(change_permissions)
            if policy_mode=='write_no_delete':
                denied(lambda:c.unlink(path));denied(lambda:c.rename(path,path+'.renamed'))
                report[share]={'staffReadWrite':True,'deleteDenied':True,'renameDenied':True,'ownerWriteDacDenied':True}
            else:
                # Owner can edit, rename, and delete own file; cannot WRITE_DAC.
                own_tmp=prefix+'\\own-tmp.txt'
                ft=handle(c,own_tmp,0x13019f,2)
                try:c.write(ft,b'v1',0)
                finally:c.close(ft)
                c.rename(own_tmp,own_tmp+'.renamed')
                c.unlink(own_tmp+'.renamed')
                f2=handle(c,path,0x12019f,5)
                try:c.write(f2,b'updated-by-owner\n',0)
                finally:c.close(f2)
                # Peer in same department can read owner's file, cannot modify/rename/delete/WRITE_DAC,
                # and can upload/modify/delete own file inside owner's directory.
                cb=connect(share,peer_credentials)
                fr=handle(cb,path,0x120089,1)
                try:assert cb.read(fr,0,64)==b'updated-by-owner\n'
                finally:cb.close(fr)
                denied(lambda:handle(cb,path,0x120116,1))
                denied(lambda:cb.unlink(path))
                denied(lambda:cb.rename(path,path+'.peer'))
                denied(lambda:change_permissions(cb,path))
                peer_path=prefix+'\\peer.txt'
                fp=handle(cb,peer_path,0x13019f,2)
                try:cb.write(fp,b'peer-payload\n',0);assert cb.read(fp,0,64)==b'peer-payload\n'
                finally:cb.close(fp)
                del cb;gc.collect()
                # Owner of directory cannot modify, rename, or delete peer's file inside it.
                denied(lambda:handle(c,peer_path,0x120116,1))
                denied(lambda:c.unlink(peer_path))
                denied(lambda:c.rename(peer_path,peer_path+'.stolen'))
                denied(lambda:c.rmdir(prefix), codes=(0xc0000022, 0xc0000101))
                report[share]={
                    'ownerEditRenameDelete':True,'ownerWriteDacDenied':True,
                    'peerReadAllowed':True,'peerEditRenameDeleteDenied':True,
                    'dirOwnerCannotModifyOrDeletePeerFile':True,
                }
            del c;gc.collect()
        db.add_remove_group_members(leadership,[name],add_members_operation=True)
        for share in departments:
            c=connect(share);path=prefix+'\\probe.txt'
            f=handle(c,path,0x40000);c.close(f)
            c.unlink(path)
            if policy_mode=='owner_modify':
                peer_path=prefix+'\\peer.txt'
                fp=handle(c,peer_path,0x40000);c.close(fp)
                c.unlink(peer_path)
            c.rmdir(prefix)
            created.remove(share)
            report[share].update(leadershipDelete=True,leadershipWriteDac=True)
            del c;gc.collect()
    finally:
        if guid is not None:
            assert bytes(find(name)['objectGUID'][0])==guid,'Temporary identity changed; refuse cleanup of another object'
            # Cleanup only this invocation's random probe names, with the same
            # leadership role used in acceptance. Never touch customer files.
            if created:
                db.add_remove_group_members(leadership,[name],add_members_operation=True)
                for share in created:
                    try:
                        c=connect(share)
                        for file in ('probe.txt','probe.txt.renamed','probe.txt.peer','own-tmp.txt','own-tmp.txt.renamed','peer.txt','peer.txt.stolen'):
                            try:c.unlink(prefix+'\\'+file)
                            except NTSTATUSError as error:
                                if error.args[0]&0xffffffff!=0xc0000034:raise
                        c.rmdir(prefix);del c;gc.collect()
                    except Exception:pass
            db.delete(find(name).dn)
            assert not db.search(base=base,expression='(sAMAccountName='+name+')',attrs=['objectGUID'])
        if peer_guid is not None:
            assert bytes(find(peer)['objectGUID'][0])==peer_guid,'Temporary peer identity changed; refuse cleanup of another object'
            db.delete(find(peer).dn)
            assert not db.search(base=base,expression='(sAMAccountName='+peer+')',attrs=['objectGUID'])
        assert {str(n).lower() for n in find(leadership).get('member',[])}==expected
    assert not created,'Probe file cleanup incomplete'
    return {'passed':True,'policyMode':policy_mode,'shares':report,'unauthorizedSharesDenied':True,'temporaryIdentityRemoved':True,'leadershipMembersUnchanged':True,'existingEmployeePasswordsUsed':False}


if __name__=='__main__':
    print(json.dumps(main(json.load(sys.stdin))))
