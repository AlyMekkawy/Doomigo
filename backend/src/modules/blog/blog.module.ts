import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MediaModule } from '../../common/media/media.module';
import { AuthModule } from '../auth/auth.module';
import { ItinerariesModule } from '../itineraries/itineraries.module';
import { UsersModule } from '../users/users.module';
import { AuthorsController } from './authors.controller';
import { AuthorsService } from './authors.service';
import { BlogImagesController } from './blog-images.controller';
import { BlogImagesService } from './blog-images.service';
import { BlogController } from './blog.controller';
import { CommentsController } from './comments.controller';
import { BlogService } from './blog.service';
import { TagsController } from './tags.controller';
import { BlogPost, BlogPostSchema } from './schemas/blog-post.schema';
import { Comment, CommentSchema } from './schemas/comment.schema';
import { Like, LikeSchema } from './schemas/like.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: BlogPost.name, schema: BlogPostSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: Like.name, schema: LikeSchema },
    ]),
    // JwtAuthGuard for create / mine / edit / delete / comment / like; UsersService for author names (BLG-02, ACC-12).
    AuthModule,
    UsersModule,
    // StorageService: a deleted post's image files are removed too (BLG-04).
    // ImageUploadService: images attached to a post (BLG-10).
    MediaModule,
    // ItinerariesService: the itinerary linked from a post (BLG-13).
    ItinerariesModule,
  ],
  controllers: [
    BlogController,
    TagsController,
    CommentsController,
    BlogImagesController,
    AuthorsController,
  ],
  providers: [BlogService, BlogImagesService, AuthorsService],
  exports: [BlogService],
})
export class BlogModule {}
