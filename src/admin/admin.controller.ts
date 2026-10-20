import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import type { ActivationLink, AdminUser, CreatedUser } from '@kanban/contract';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, SystemAdminOnly } from '../auth/decorators';
import { AdminService } from './admin.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@SystemAdminOnly()
@Controller('admin/users')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(): Promise<AdminUser[]> {
    return this.admin.list();
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto): Promise<CreatedUser> {
    return this.admin.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto): Promise<AdminUser> {
    return this.admin.update(user, id, dto);
  }

  @Post(':id/activation-link')
  activationLink(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<ActivationLink> {
    return this.admin.activationLink(user, id);
  }
}
